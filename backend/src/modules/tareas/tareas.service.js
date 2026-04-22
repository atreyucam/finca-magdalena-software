// backend/src/modules/tareas/tareas.service.js
const { Op } = require("sequelize");
const { models, sequelize } = require("../../db");
const invService = require("../inventario/inventario.service"); // Se actualizará en Sección 3
const prodService = require("../produccion/produccion.service");
const notifs = require('../notificaciones/notificaciones.service');
const { formatoFechaHoraCorta } = require("../../utils/fechas");
const { convertir } = require("../../utils/units"); // ✅ Usamos la nueva utilidad
const { assertTaskResourceAccess } = require("./tareas.access");
const {
  assertCurrentUserCanOperateLote,
  assertFincaScope,
  assertUsersHaveScopeToFinca,
  listScopedFincaIds,
} = require("../fincas/fincaScope.service");

// --- Helpers de Error ---
function badRequest(msg) { const e = new Error(msg || "Solicitud inválida"); e.status = 400; e.code = "BAD_REQUEST"; return e; }
function forbidden(msg) { const e = new Error(msg || "Prohibido"); e.status = 403; e.code = "FORBIDDEN"; return e; }
function notFound(msg) { const e = new Error(msg || "No encontrado"); e.status = 404; e.code = "NOT_FOUND"; return e; }

const TIPO_NOMBRES = {
  poda: "Poda",
  maleza: "Control de malezas",
  nutricion: "Fertilizacion",
  fitosanitario: "Control fitosanitario",
  enfundado: "Enfundado",
  cosecha: "Cosecha",
};

const METODOS_MALEZA_VALIDOS = new Set(["manual", "quimico"]);

const CALIDADES_POR_TIPO_ENTREGA = {
  exportacion: ["grande", "pequeno"],
  nacional: ["primera", "segunda", "tercera", "cuarta", "quinta", "rechazo"],
};

const CAUSAS_RECHAZO_VALIDAS = new Set(["DanoFisico", "Plaga", "Calibre", "Otro"]);

function asText(value) {
  return String(value ?? "").trim();
}

function asLower(value) {
  return asText(value).toLowerCase();
}

function asPositiveInteger(value, fieldName) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) {
    throw badRequest(`${fieldName} debe ser un entero positivo`);
  }
  return n;
}

function asIntegerInRange(value, min, max, fieldName) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw badRequest(`${fieldName} debe ser un entero entre ${min} y ${max}`);
  }
  return n;
}

function parseFechaProgramada(value) {
  if (value === undefined || value === null || value === "") {
    throw badRequest("Fecha programada es obligatoria.");
  }

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw badRequest("Fecha programada inválida.");
    return value;
  }

  const raw = String(value).trim();
  // Exigimos fecha + hora real (ej: 2026-03-09T14:35 o ISO completo).
  const hasDateTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw);
  if (!hasDateTime) {
    throw badRequest(
      "Fecha programada debe incluir fecha y hora (ej. 2026-03-09T14:35)."
    );
  }

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    throw badRequest("Fecha programada inválida.");
  }

  return parsed;
}

function mapTipoNombre(codigo, fallback) {
  if (!codigo) return fallback || "";
  return TIPO_NOMBRES[String(codigo).toLowerCase()] || fallback || "";
}

function buildTaskNotificationName({ titulo, tipoCodigo, tipoNombre } = {}) {
  const safeTitle = asText(titulo);
  if (safeTitle) return safeTitle;

  const activityName = asText(mapTipoNombre(tipoCodigo, tipoNombre));
  if (activityName) return activityName;

  return "Actividad agricola";
}

function buildTaskNotificationLoteSuffix(loteNombre) {
  const safeLote = asText(loteNombre);
  return safeLote ? ` (Lote: ${safeLote})` : "";
}

function buildTaskNotificationContext(tarea = {}) {
  const tipoCodigo = tarea?.tipo_codigo || tarea?.TipoActividad?.codigo;
  const tipoNombre = tarea?.TipoActividad?.nombre;
  const nombreTarea = buildTaskNotificationName({
    titulo: tarea?.titulo,
    tipoCodigo,
    tipoNombre,
  });
  const loteNombre = tarea?.Lote?.nombre || tarea?.lote?.nombre || tarea?.lote_nombre || "";

  return {
    nombreTarea,
    loteNombre,
    loteSuffix: buildTaskNotificationLoteSuffix(loteNombre),
  };
}

function normalizarMetodoMaleza(value) {
  const metodo = asLower(value);
  if (!METODOS_MALEZA_VALIDOS.has(metodo)) {
    throw badRequest("MALEZA: metodo debe ser 'manual' o 'quimico'.");
  }
  return metodo;
}

function normalizarClasificacionCosecha(input = {}) {
  const src =
    input && typeof input === "object" && !Array.isArray(input) ? input : {};

  const exportacion = Math.max(0, Number(src.exportacion || 0));
  const nacional = Math.max(0, Number(src.nacional || 0));
  const rechazo = Math.max(0, Number(src.rechazo || 0));
  const total = exportacion + nacional + rechazo;

  return {
    exportacion,
    nacional,
    rechazo,
    total_gavetas: total,
  };
}

function sanitizarProduccionLotesCosecha(rows = []) {
  if (!Array.isArray(rows)) {
    throw badRequest("COSECHA: produccion_lotes debe ser un arreglo.");
  }

  const agrupado = new Map();
  for (const row of rows) {
    const loteId = asPositiveInteger(row?.lote_id, "COSECHA: lote_id en produccion_lotes");
    const unidad = asText(row?.unidad || "GAVETA").toUpperCase();
    const clasificacion = normalizarClasificacionCosecha(
      row?.clasificacion && typeof row.clasificacion === "object"
        ? row.clasificacion
        : row
    );

    if (clasificacion.total_gavetas <= 0) {
      throw badRequest(`COSECHA: el lote ${loteId} debe tener produccion mayor a 0.`);
    }

    const key = `${loteId}:${unidad}`;
    const current = agrupado.get(key) || {
      lote_id: loteId,
      unidad,
      clasificacion: { exportacion: 0, nacional: 0, rechazo: 0, total_gavetas: 0 },
    };

    current.clasificacion.exportacion += clasificacion.exportacion;
    current.clasificacion.nacional += clasificacion.nacional;
    current.clasificacion.rechazo += clasificacion.rechazo;
    current.clasificacion.total_gavetas =
      current.clasificacion.exportacion +
      current.clasificacion.nacional +
      current.clasificacion.rechazo;

    agrupado.set(key, current);
  }

  return [...agrupado.values()];
}

function sanitizarDetallesCosecha(detalle = {}) {
  const produccionLotes = Array.isArray(detalle?.produccion_lotes)
    ? sanitizarProduccionLotesCosecha(detalle.produccion_lotes)
    : null;

  // Compatibilidad: acepta estructura nueva (objeto) o legado (array por destino).
  if (Array.isArray(detalle?.clasificacion)) {
    const acumulado = { exportacion: 0, nacional: 0, rechazo: 0 };
    for (const row of detalle.clasificacion) {
      const destino = asLower(row?.destino);
      const gabetas = Math.max(0, Number(row?.gabetas || 0));
      if (destino.includes("export")) acumulado.exportacion += gabetas;
      else if (destino.includes("nacional")) acumulado.nacional += gabetas;
      else if (destino.includes("rechazo")) acumulado.rechazo += gabetas;
    }
    const out = {
      clasificacion: normalizarClasificacionCosecha(acumulado),
      total_gavetas: normalizarClasificacionCosecha(acumulado).total_gavetas,
    };
    if (produccionLotes?.length) out.produccion_lotes = produccionLotes;
    if (detalle?.unidad || produccionLotes?.[0]?.unidad) out.unidad = asText(detalle?.unidad || produccionLotes?.[0]?.unidad).toUpperCase();
    return out;
  }

  const clasificacion = normalizarClasificacionCosecha(
    detalle?.clasificacion && typeof detalle.clasificacion === "object"
      ? detalle.clasificacion
      : detalle
  );

  const out = {
    clasificacion,
    total_gavetas: clasificacion.total_gavetas,
  };
  if (produccionLotes?.length) out.produccion_lotes = produccionLotes;
  if (detalle?.unidad || produccionLotes?.[0]?.unidad) out.unidad = asText(detalle?.unidad || produccionLotes?.[0]?.unidad).toUpperCase();
  return out;
}

function normalizarCausaRechazo(value) {
  const causa = asLower(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  if (!causa) return "Otro";
  if (causa === "danomecanico") return "DanoFisico";
  if (causa === "danofisico") return "DanoFisico";
  if (causa === "manipulacion") return "Otro";
  if (causa === "plaga") return "Plaga";
  if (causa === "calibre") return "Calibre";
  return "Otro";
}

function inferirTipoEntrega(calidadNorm) {
  if (CALIDADES_POR_TIPO_ENTREGA.exportacion.includes(calidadNorm)) return "exportacion";
  if (CALIDADES_POR_TIPO_ENTREGA.nacional.includes(calidadNorm)) return "nacional";
  return null;
}

function normalizarLiquidacion(liquidacion = []) {
  if (!Array.isArray(liquidacion)) throw badRequest("COSECHA: liquidacion debe ser un arreglo.");

  return liquidacion.map((l, idx) => {
    const calidadNorm = asLower(l?.calidad);
    const tipoEntrega = asLower(l?.tipo_entrega) || inferirTipoEntrega(calidadNorm) || "nacional";

    if (!CALIDADES_POR_TIPO_ENTREGA[tipoEntrega]) {
      throw badRequest(`COSECHA: tipo_entrega inválido en fila ${idx + 1}.`);
    }

    const calidad = calidadNorm;
    if (!CALIDADES_POR_TIPO_ENTREGA[tipoEntrega].includes(calidad)) {
      throw badRequest(
        `COSECHA: calidad '${l?.calidad || ""}' no permitida para tipo_entrega '${tipoEntrega}'.`
      );
    }

    return {
      tipo_entrega: tipoEntrega,
      calidad,
      gabetas: Number(l?.gabetas) || 0,
      novedad: asText(l?.novedad),
      valor_total: Number(l?.valor_total) || 0,
    };
  });
}

function normalizarRechazos(rechazos = []) {
  if (!Array.isArray(rechazos)) throw badRequest("COSECHA: rechazos debe ser un arreglo.");

  return rechazos.map((r) => {
    const causa = normalizarCausaRechazo(r?.causa);
    if (!CAUSAS_RECHAZO_VALIDAS.has(causa)) {
      throw badRequest("COSECHA: causa de rechazo inválida.");
    }

    return {
      causa,
      observacion: asText(r?.observacion),
      kg: Number(r?.kg) || 0,
    };
  });
}

function validarYNormalizarGradoMaduracion(value) {
  if (value === undefined || value === null || value === "") return null;
  return asIntegerInRange(value, 1, 8, "grado_maduracion");
}

function normalizarDetalleParaRespuesta(tipoCodigo, detalle = {}) {
  const out = { ...(detalle || {}) };

  if (tipoCodigo === "poda") {
    if (out.numero_plantas_intervenir === undefined && out.porcentaje_plantas_plan_pct !== undefined) {
      out.numero_plantas_intervenir = out.porcentaje_plantas_plan_pct;
    }
    if (
      out.numero_plantas_intervenidas_real === undefined &&
      out.porcentaje_plantas_real_pct !== undefined
    ) {
      out.numero_plantas_intervenidas_real = out.porcentaje_plantas_real_pct;
    }
  }

  if (tipoCodigo === "enfundado") {
    if (out.numero_fundas_colocadas === undefined && out.porcentaje_frutos_plan_pct !== undefined) {
      out.numero_fundas_colocadas = out.porcentaje_frutos_plan_pct;
    }
    if (
      out.numero_fundas_colocadas_real === undefined &&
      out.porcentaje_frutos_real_pct !== undefined
    ) {
      out.numero_fundas_colocadas_real = out.porcentaje_frutos_real_pct;
    }
  }

  if (tipoCodigo === "cosecha") {
    return sanitizarDetallesCosecha(out);
  }

  return out;
}

// --- Utilidad Socket ---
function emitTarea(io, tareaId, type, payload = {}) {
  if (!io) return;
  io.emit("tareas:update");
  io.to(`tarea:${tareaId}`).emit(`tarea:${type}`, { tareaId, ...payload });
}

// Helper para comparar arrays de filas
const diffFilas = (oldArr = [], newArr = []) => {
    // Si es la primera vez
    if (!oldArr.length && newArr.length) return "Registro inicial de filas.";

    const cambios = [];
    // Mapa para búsqueda rápida
    const oldMap = new Map(oldArr.map(f => [f.numero, f.gabetas]));
    
    newArr.forEach(f => {
        const oldVal = oldMap.get(f.numero);
        if (oldVal === undefined) {
            cambios.push(`Fila ${f.numero}: Nueva (${f.gabetas})`);
        } else if (Number(oldVal) !== Number(f.gabetas)) {
            cambios.push(`Fila ${f.numero}: ${oldVal} -> ${f.gabetas}`);
        }
    });

    // Detectar eliminadas
    const newMap = new Map(newArr.map(f => [f.numero, true]));
    oldArr.forEach(f => {
        if (!newMap.has(f.numero)) cambios.push(`Fila ${f.numero}: Eliminada`);
    });

    return cambios.length > 0 ? `Cambios en filas: ${cambios.join(", ")}` : null;
};

const diffLogistica = (oldObj = {}, newObj = {}) => {
    const cambios = [];
    if (oldObj.centro_acopio !== newObj.centro_acopio) 
        cambios.push(`Centro: "${oldObj.centro_acopio || 'N/A'}" -> "${newObj.centro_acopio}"`);
    
    if (Number(oldObj.gabetas_entregadas) !== Number(newObj.gabetas_entregadas)) 
        cambios.push(`Entregadas: ${oldObj.gabetas_entregadas || 0} -> ${newObj.gabetas_entregadas}`);
    
    if (Number(oldObj.gabetas_devueltas) !== Number(newObj.gabetas_devueltas)) 
        cambios.push(`Devueltas: ${oldObj.gabetas_devueltas || 0} -> ${newObj.gabetas_devueltas}`);

    return cambios.length > 0 ? `Logística: ${cambios.join(", ")}` : null;
};

const diffLiquidacion = (oldArr = [], newArr = [], oldTotal, newTotal) => {
    if (!oldArr.length && newArr.length) return `Registro inicial liquidación ($${newTotal}).`;
    if (oldTotal !== newTotal) return `Cambio en liquidación total: $${oldTotal} -> $${newTotal}`;
    return null;
};

// Helper para comparar logística
const diffEntrega = (oldObj = {}, newObj = {}) => {
    let cambios = [];
    if (oldObj.centro_acopio !== newObj.centro_acopio) cambios.push(`Centro: ${oldObj.centro_acopio || 'N/A'} -> ${newObj.centro_acopio}`);
    if (oldObj.gabetas_entregadas !== newObj.gabetas_entregadas) cambios.push(`Entregadas: ${oldObj.gabetas_entregadas || 0} -> ${newObj.gabetas_entregadas}`);
    return cambios.join(", ");
};


async function getPropietariosIds() {
  const owners = await models.Usuario.findAll({
    include: [{ model: models.Role, where: { nombre: 'Propietario' } }],
    where: { estado: 'Activo' },
    attributes: ['id'],
  });
  return owners.map(o => o.id);
}

async function getAsignadosIds(tareaId) {
  const rows = await models.TareaAsignacion.findAll({
    where: { tarea_id: tareaId },
    attributes: ['usuario_id'],
  });
  return rows.map(r => r.usuario_id);
}

function uniqIds(arr = []) {
  return [...new Set(arr.map(String))].map(Number);
}

async function getNombreUsuario(usuarioId) {
  const u = await models.Usuario.findByPk(usuarioId, { attributes: ['nombres','apellidos'] });
  if (!u) return "Usuario";
  return `${u.nombres || ""} ${u.apellidos || ""}`.trim() || "Usuario";
}

function buildReservaComentario(resultado = {}) {
  const status = resultado?.resultado_global;
  if (status === "EXITOSA") {
    return "Inventario V2: reserva explícita creada correctamente para la tarea.";
  }
  if (status === "PARCIAL") {
    return "Inventario V2: reserva parcial creada; la tarea mantiene faltantes pendientes de gestión manual.";
  }
  if (status === "BLOQUEADA") {
    return "Inventario V2: reserva bloqueada por falta total de stock disponible; la tarea queda creada sin reserva activa.";
  }
  return null;
}

async function intentarReservarInventarioParaTarea({ tareaId, actor, estadoTarea = "Pendiente", transaction }) {
  const tareaItems = await models.TareaItem.findAll({
    where: { tarea_id: tareaId },
    attributes: ["id", "item_id", "unidad_id", "cantidad_planificada"],
    order: [["idx", "ASC"], ["id", "ASC"]],
    transaction,
  });

  if (!tareaItems.length) return null;

  const resultado = await invService.reservarInventarioParaTarea({
    tarea_id: tareaId,
    actor,
    items: tareaItems.map((item) => ({
      tarea_item_id: item.id,
      item_id: item.item_id,
      cantidad: Number(item.cantidad_planificada),
      unidad_id: item.unidad_id,
    })),
  }, { transaction });

  const comentario = buildReservaComentario(resultado);
  if (comentario) {
    await models.TareaEstado.create({
      tarea_id: tareaId,
      estado: estadoTarea,
      usuario_id: actor?.sub ?? actor?.id ?? null,
      comentario,
      fecha: new Date(),
    }, { transaction });
  }

  return resultado;
}

function mapNovedadDTO(novedad) {
  const j = novedad?.toJSON ? novedad.toJSON() : (novedad || {});
  const autor = j.usuario || j.Usuario || null;
  const nombreAutor = autor ? `${autor.nombres || ""} ${autor.apellidos || ""}`.trim() : "Usuario";

  return {
    id: j.id,
    tarea_id: j.tarea_id,
    autor_id: j.autor_id,
    texto: j.texto,
    created_at: j.created_at,
    updated_at: j.updated_at,
    usuario: autor
      ? {
          id: autor.id,
          nombres: autor.nombres,
          apellidos: autor.apellidos,
          nombre: nombreAutor || "Usuario",
        }
      : null,
  };
}

exports.actualizarAsignaciones = async (currentUser, tareaId, body, io) => {
  if (!["Propietario", "Tecnico"].includes(currentUser.role)) throw forbidden();

  const { usuarios = [] } = body;
  const tarea = await models.Tarea.findByPk(tareaId, {
    include: [
      { model: models.TipoActividad, attributes: ["codigo", "nombre"] },
      { model: models.Lote, attributes: ["id", "nombre"] },
    ],
  });
  if (!tarea) throw notFound();
  if (["Verificada", "Cancelada"].includes(tarea.estado)) throw badRequest("No se puede reasignar en este estado.");

  const nuevos = uniqIds(usuarios);
  const lote = await models.Lote.findByPk(tarea.lote_id, { attributes: ["id", "finca_id", "estado"] });
  if (!lote) throw badRequest("El lote de la tarea no existe");
  await assertCurrentUserCanOperateLote(currentUser, lote.id);
  await assertUsersHaveScopeToFinca(nuevos, lote.finca_id, {
    message: "Todos los asignados deben tener acceso activo a la finca de la tarea",
  });

  const existentesRows = await models.TareaAsignacion.findAll({
    where: { tarea_id: tareaId },
    attributes: ["usuario_id"],
  });
  const existentes = existentesRows.map(r => Number(r.usuario_id));

  const aAgregar = nuevos.filter(id => !existentes.includes(id));
  const aRemover = existentes.filter(id => !nuevos.includes(id));

  await sequelize.transaction(async (t) => {
    if (aRemover.length) {
      await models.TareaAsignacion.destroy({
        where: { tarea_id: tareaId, usuario_id: aRemover },
        transaction: t
      });
    }

    if (aAgregar.length) {
      const bulk = aAgregar.map(uid => ({
        tarea_id: tareaId,
        usuario_id: uid,
        rol_en_tarea: 'Ejecutor',
        asignado_por_id: currentUser.sub
      }));
      await models.TareaAsignacion.bulkCreate(bulk, { transaction: t });
    }

    if (tarea.estado === 'Pendiente' && nuevos.length > 0) {
      tarea.estado = 'Asignada';
      await tarea.save({ transaction: t });
    }
  });

  // ✅ SOCKET refresh
  if (io) emitTarea(io, tareaId, "asignaciones", { tareaId });

  // ✅ NOTIFICAR REMOVIDOS (Regla 3)
  const quien = await getNombreUsuario(currentUser.sub);
  const ref = {
    tarea_id: tareaId,
    lote_id: tarea.lote_id,
    cosecha_id: tarea.cosecha_id,
    actor_id: currentUser.sub,
  };
  const taskContext = buildTaskNotificationContext(tarea);

  for (const uid of aRemover) {
    await notifs.crearYEmitir(io, uid, {
      tipo: "Tarea",
      titulo: "Removido de una tarea",
      mensaje: `Fuiste removido de la tarea "${taskContext.nombreTarea}"${taskContext.loteSuffix} por ${quien}.`,
      referencia: ref,
      actor_id: currentUser.sub,
      prioridad: "Alerta",
    });
  }

  // (Opcional) también notificar a los nuevos asignados
  for (const uid of aAgregar) {
    await notifs.crearYEmitir(io, uid, {
      tipo: "Tarea",
      titulo: "Nueva tarea asignada",
      mensaje: `Se te asignó la tarea "${taskContext.nombreTarea}"${taskContext.loteSuffix}.`,
      referencia: ref,
      actor_id: currentUser.sub,
      prioridad: "Alerta",
    });
  }

  return await exports.obtenerTarea(currentUser, tareaId);
};


// =====================================================================
// 🧠 MOTOR DE REGLAS DE NEGOCIO (BPA - Buenas Prácticas Agrícolas)
// =====================================================================

const REGLAS_BPA = {
  poda: (d) => {
    if (!d.tipo) throw badRequest("PODA: El 'tipo' (Formación/Sanitaria/Producción) es obligatorio.");
    const numeroPlantas = asPositiveInteger(
      d.numero_plantas_intervenir ?? d.porcentaje_plantas_plan_pct,
      "PODA: numero_plantas_intervenir"
    );
    return {
      tipo: d.tipo,
      herramientas_desinfectadas: d.herramientas_desinfectadas || false,
      disposicion_restos: d.disposicion_restos || 'Compostaje en sitio',
      numero_plantas_intervenir: numeroPlantas,
      numero_plantas_intervenidas_real: 0,
    };
  },
  maleza: (d) => {
    if (!d.metodo) throw badRequest("MALEZA: El 'metodo' es obligatorio.");
    return {
      metodo: normalizarMetodoMaleza(d.metodo),
      cobertura_planificada_pct: Number(d.cobertura_planificada_pct || d.cobertura_estimada_pct) || 0,
      cobertura_real_pct: 0,
    };
  },
  nutricion: (d) => {
    if (!d.metodo_aplicacion) throw badRequest("NUTRICIÓN: Método de aplicación requerido.");
    return {
      metodo_aplicacion: d.metodo_aplicacion,
      clima_inicio: d.clima_inicio || null,
      epp_verificado: d.epp_verificado || false,
      periodo_reingreso_horas: Number(d.periodo_reingreso_horas) || 4,
      porcentaje_plantas_plan_pct: Number(d.porcentaje_plantas_plan_pct) || 100,
      porcentaje_plantas_real_pct: 0
    };
  },
  fitosanitario: (d) => {
    if (!d.plaga_enfermedad) throw badRequest("FITO: Debes especificar la Plaga o Enfermedad.");
    if (!d.periodo_carencia_dias) throw badRequest("FITO: El Período de Carencia es obligatorio por seguridad alimentaria.");
    return {
      plaga_enfermedad: d.plaga_enfermedad,
      periodo_carencia_dias: Number(d.periodo_carencia_dias),
      periodo_reingreso_horas: Number(d.periodo_reingreso_horas) || 24,
      
      // 🟢 CAMBIO AQUÍ: Usamos lo que mande el front (el nombre del recurso) o un default genérico
      equipo_aplicacion: d.equipo_aplicacion || 'Aplicación Manual', 
      
      epp_verificado: d.epp_verificado || false,
      clima_inicio: d.clima_inicio || null,
      porcentaje_plantas_plan_pct: Number(d.porcentaje_plantas_plan_pct) || 100,
      porcentaje_plantas_real_pct: 0
    };
  },
  enfundado: (d) => {
    const numeroFundas = asPositiveInteger(
      d.numero_fundas_colocadas ?? d.porcentaje_frutos_plan_pct,
      "ENFUNDADO: numero_fundas_colocadas"
    );
    return {
      numero_fundas_colocadas: numeroFundas,
      numero_fundas_colocadas_real: 0,
      material_funda: d.material_funda || 'Estándar'
    };
  },
  // ---------------------------------------------------------
  // 🟢 MODIFICACIÓN: Actualizar esquema de Cosecha
  // ---------------------------------------------------------
  cosecha: (d) => {
    return sanitizarDetallesCosecha(d);
  }
};

/**
 * Valida y sanea el JSON de detalles según el tipo de actividad.
 */
function validarDetalles(tipoCodigo, detallesRaw) {
  const sanitizer = REGLAS_BPA[tipoCodigo.toLowerCase()];
  if (!sanitizer) return detallesRaw; // Si no hay regla específica, guarda tal cual (fallback)
  return sanitizer(detallesRaw);
}

// =====================================================================
// 📝 SERVICIOS CRUD
// =====================================================================
/**
 * 1. CREAR TAREA
 * Integra la validación obligatoria: El Lote y la Cosecha deben pertenecer a la misma Finca.
 */
exports.crearTarea = async (currentUser, data, io) => {
  if (!["Propietario", "Tecnico"].includes(currentUser.role)) throw forbidden();

  const {
    titulo, fecha_programada, lote_id, cosecha_id, periodo_id,
    tipo_codigo, tipo_id, descripcion, metodologia, asignados = [], detalle = {}, items = []
  } = data;

  if (!lote_id || !fecha_programada || !cosecha_id) {
    throw badRequest("Faltan campos obligatorios (Lote, Fecha programada, Periodo).");
  }

  const fechaProgramada = parseFechaProgramada(fecha_programada);

  // --- 🛡️ VALIDACIÓN DE INTEGRIDAD FINCA-LOTE-COSECHA ---
  const lote = await assertCurrentUserCanOperateLote(currentUser, lote_id);

  const cosecha = await models.Cosecha.findByPk(cosecha_id);
  if (!cosecha) throw badRequest("El periodo seleccionado no existe.");
  if (cosecha.estado !== "Activa") throw badRequest("El periodo seleccionado no está activo.");
  await assertFincaScope(currentUser, lote.finca_id);

  if (String(lote.finca_id) !== String(cosecha.finca_id)) {
    throw badRequest(
      `Conflicto de ubicación: El lote pertenece a la finca ID ${lote.finca_id} pero el periodo seleccionado es de la finca ID ${cosecha.finca_id}. No se pueden cruzar datos entre fincas.`
    );
  }
  // -------------------------------------------------------

  // Resolver Tipo Actividad
  let finalTipoCodigo = tipo_codigo;
  let finalTipoId = tipo_id;

  if (!finalTipoId && finalTipoCodigo) {
    const t = await models.TipoActividad.findOne({ where: { codigo: finalTipoCodigo } });
    if (!t) throw badRequest("Tipo de actividad inválido");
    finalTipoId = t.id;
  } else if (finalTipoId && !finalTipoCodigo) {
    const t = await models.TipoActividad.findByPk(finalTipoId);
    if (!t) throw badRequest("ID Tipo inválido");
    finalTipoCodigo = t.codigo;
  }

  const detallesJSON = validarDetalles(finalTipoCodigo, detalle);
  const metodologiaFinal = asText(metodologia ?? descripcion) || null;

  // 1) Crear dentro de TX
  const result = await sequelize.transaction(async (t) => {
    const tarea = await models.Tarea.create({
      titulo,
      tipo_id: finalTipoId,
      lote_id,
      cosecha_id,
      periodo_id: periodo_id || null,
      fecha_programada: fechaProgramada,
      descripcion: metodologiaFinal,
      creador_id: currentUser.sub,
      estado: "Pendiente",
      detalles: detallesJSON,
    }, { transaction: t });

    let inventarioReserva = null;
    if (items.length > 0) {
      await crearItemsTarea(t, tarea.id, items);
      inventarioReserva = await intentarReservarInventarioParaTarea({
        tareaId: tarea.id,
        actor: currentUser,
        estadoTarea: "Pendiente",
        transaction: t,
      });
    }

    await models.TareaEstado.create({
      tarea_id: tarea.id,
      estado: "Pendiente",
      usuario_id: currentUser.sub,
      comentario: "Tarea creada en el sistema",
      fecha: new Date(),
    }, { transaction: t });

    let asignadosIds = [];
    if (asignados.length > 0) {
      await assertUsersHaveScopeToFinca(asignados, lote.finca_id, {
        transaction: t,
        message: "Todos los asignados deben tener acceso activo a la finca del lote",
      });
      const validUsers = await models.Usuario.findAll({
        where: { id: asignados, estado: "Activo" },
        attributes: ["id"],
        transaction: t
      });

      const bulk = validUsers.map(u => ({
        tarea_id: tarea.id,
        usuario_id: u.id,
        rol_en_tarea: "Ejecutor",
        asignado_por_id: currentUser.sub
      }));

      await models.TareaAsignacion.bulkCreate(bulk, { transaction: t });

      tarea.estado = "Asignada";
      await tarea.save({ transaction: t });

      await models.TareaEstado.create({
        tarea_id: tarea.id,
        estado: "Asignada",
        usuario_id: currentUser.sub,
        comentario: "Personal asignado automáticamente al pool compartido",
        fecha: new Date(),
      }, { transaction: t });

      asignadosIds = validUsers.map(u => u.id);
    }

    // devolvemos datos para notificar fuera
    return {
      tareaId: tarea.id,
      titulo: tarea.titulo,
      tipo_codigo: finalTipoCodigo,
      fecha_programada: tarea.fecha_programada,
      lote_id: tarea.lote_id,
      cosecha_id: tarea.cosecha_id,
      creador_id: tarea.creador_id,
      asignadosIds,
      inventario_reserva: inventarioReserva,
    };
  });

  // 2) Notificar FUERA de TX (seguro)
  const {
    tareaId, asignadosIds, creador_id,
  } = result;

  // (Opcional) si quieres datos “bonitos” en el mensaje
  // - evita includes pesados, solo nombres puntuales
  const loteInfo = await models.Lote.findByPk(result.lote_id, { attributes: ["id", "nombre"] });
  const fechaTxt = new Date(result.fecha_programada).toLocaleDateString("es-EC");
  const taskName = buildTaskNotificationName({
    titulo: result.titulo,
    tipoCodigo: result.tipo_codigo,
  });
  const loteSuffix = buildTaskNotificationLoteSuffix(loteInfo?.nombre);

  const ref = {
    tarea_id: tareaId,
    lote_id: result.lote_id,
    cosecha_id: result.cosecha_id,
    actor_id: currentUser.sub,
  };

  const asignadosSet = new Set(asignadosIds.map(String));
  const creadorEstaAsignado = asignadosSet.has(String(creador_id));

  // A) notif al creador
  if (creadorEstaAsignado) {
    await notifs.crearYEmitir(io, creador_id, {
      tipo: "Tarea",
      titulo: "Tarea creada y asignada",
      mensaje: `Se creó y se te asignó la tarea "${taskName}" para el ${fechaTxt}${loteSuffix}.`,
      referencia: ref,
      actor_id: currentUser.sub,
      prioridad: "Info",
    });
  } else {
    await notifs.crearYEmitir(io, creador_id, {
      tipo: "Tarea",
      titulo: "Tarea creada",
      mensaje: `Creaste la tarea "${taskName}" para el ${fechaTxt}${loteSuffix}.`,
      referencia: ref,
      actor_id: currentUser.sub,
      prioridad: "Info",
    });
  }

  // B) notif a asignados (excepto creador si ya se notificó arriba como “creada y asignada”)
  const destinatarios = asignadosIds
    .map(String)
    .filter(uid => !(creadorEstaAsignado && uid === String(creador_id)));

  for (const uid of destinatarios) {
    await notifs.crearYEmitir(io, uid, {
      tipo: "Tarea",
      titulo: "Nueva tarea asignada",
      mensaje: `Se te asignó la tarea "${taskName}" para el ${fechaTxt}${loteSuffix}.`,
      referencia: ref,
      actor_id: currentUser.sub,
      prioridad: "Alerta",
    });
  }

  // (Opcional) sockets si ya estás usando io para refrescar UI en tiempo real
  // io?.to(`user:${creador_id}`)?.emit("notif:nueva");
  // for (const uid of destinatarios) io?.to(`user:${uid}`)?.emit("notif:nueva");

  return result; // { tareaId, asignadosIds, ... }
};


// ... Iniciar Tarea (Similar a antes, solo control de estado)
exports.iniciarTarea = async (currentUser, tareaId, comentario, io) => {
  await assertTaskResourceAccess({
    tareaId,
    userId: currentUser.sub,
    userRole: currentUser.role,
  });

  const tarea = await models.Tarea.findByPk(tareaId);
  if (!tarea) throw notFound();
  if (["Verificada", "Cancelada", "Completada"].includes(tarea.estado)) throw badRequest("Estado no permite iniciar");

  tarea.estado = "En progreso";
  if (!tarea.fecha_inicio_real) tarea.fecha_inicio_real = new Date();
  await tarea.save();

  await models.TareaEstado.create({
    tarea_id: tareaId,
    estado: "En progreso",
    usuario_id: currentUser.sub,
    comentario: comentario || "Iniciado",
    fecha: new Date()
  });

  emitTarea(io, tareaId, "estado", { estado: "En progreso" });
  return await exports.obtenerTarea(currentUser, tareaId);
};

// =====================================================================
// 🏁 COMPLETAR TAREA (Actualización del JSONB)
// =====================================================================
exports.completarTarea = async (currentUser, tareaId, body, io) => {
  await assertTaskResourceAccess({
    tareaId,
    userId: currentUser.sub,
    userRole: currentUser.role,
  });

  const tarea = await models.Tarea.findByPk(tareaId, {
    include: [
      { model: models.TipoActividad, attributes: ["codigo", "nombre"] },
      { model: models.Lote, attributes: ["id", "nombre"] },
    ],
  });
  if (!tarea) throw notFound();
  const tipoCodigo = String(tarea.TipoActividad?.codigo || "").toLowerCase();

  const { comentario, items: itemsReal = [], detalle: detalleReal = {} } = body;

  await sequelize.transaction(async (t) => {
    const reservasActivas = itemsReal.length > 0
      ? await models.ReservaInventario.findAll({
          where: { tarea_id: tareaId },
          transaction: t,
          lock: t.LOCK.UPDATE,
        })
      : [];
    const reservaPorTareaItem = new Map(
      reservasActivas
        .filter((reserva) => Number(reserva.tarea_item_id || 0) > 0)
        .map((reserva) => [Number(reserva.tarea_item_id), reserva])
    );
    const reservaPorItem = new Map(reservasActivas.map((reserva) => [Number(reserva.item_id), reserva]));

    // 1. Actualizar Consumo Real de Ítems (Trazabilidad)
    if (itemsReal.length > 0) {
      for (const itemInput of itemsReal) {
        const whereItem = itemInput.id 
          ? { id: itemInput.id, tarea_id: tareaId }
          : { item_id: itemInput.item_id, tarea_id: tareaId };

        const tareaItem = await models.TareaItem.findOne({ where: whereItem, transaction: t });
        
        if (tareaItem) {
          tareaItem.cantidad_real = Number(itemInput.cantidad_real);
          await tareaItem.save({ transaction: t });

          const reserva = reservaPorTareaItem.get(Number(tareaItem.id)) || reservaPorItem.get(Number(tareaItem.item_id));
          if (
            reserva &&
            tareaItem.categoria === "Insumo" &&
            Number(tareaItem.cantidad_real || 0) >= 0
          ) {
            await invService.registrarConsumoObservado({
              tarea_id: tareaId,
              tarea_item_id: tareaItem.id,
              reserva_id: reserva.id,
              item_id: tareaItem.item_id,
              cantidad_observada: Number(tareaItem.cantidad_real || 0),
            }, { transaction: t });
          }
        }
      }
    }

    // 2. Actualizar Detalles JSONB 
    // 🔥 CORRECCIÓN CLAVE: Hacemos un "Merge" de lo viejo con lo nuevo.
    // Esto asegura que clima, epp, herramientas, porcentajes, etc., se guarden SIEMPRE.
    const detallesActuales = tarea.detalles || {};
    const nuevosDetalles = { ...detallesActuales, ...detalleReal };

    // Asegurar tipos numéricos para consistencia en reportes
    if (nuevosDetalles.porcentaje_plantas_real_pct !== undefined)
      nuevosDetalles.porcentaje_plantas_real_pct = Number(nuevosDetalles.porcentaje_plantas_real_pct);
    if (nuevosDetalles.cobertura_real_pct !== undefined)
        nuevosDetalles.cobertura_real_pct = Number(nuevosDetalles.cobertura_real_pct);

    if (tipoCodigo === "poda") {
      if (nuevosDetalles.numero_plantas_intervenir !== undefined) {
        nuevosDetalles.numero_plantas_intervenir = asPositiveInteger(
          nuevosDetalles.numero_plantas_intervenir,
          "PODA: numero_plantas_intervenir"
        );
      }
      if (nuevosDetalles.numero_plantas_intervenidas_real !== undefined) {
        const real = Number(nuevosDetalles.numero_plantas_intervenidas_real);
        if (!Number.isInteger(real) || real < 0) {
          throw badRequest("PODA: numero_plantas_intervenidas_real debe ser entero mayor o igual a 0.");
        }
        nuevosDetalles.numero_plantas_intervenidas_real = real;
      }
    }

    if (tipoCodigo === "enfundado") {
      if (nuevosDetalles.numero_fundas_colocadas !== undefined) {
        nuevosDetalles.numero_fundas_colocadas = asPositiveInteger(
          nuevosDetalles.numero_fundas_colocadas,
          "ENFUNDADO: numero_fundas_colocadas"
        );
      }
      if (nuevosDetalles.numero_fundas_colocadas_real !== undefined) {
        const real = Number(nuevosDetalles.numero_fundas_colocadas_real);
        if (!Number.isInteger(real) || real < 0) {
          throw badRequest("ENFUNDADO: numero_fundas_colocadas_real debe ser entero mayor o igual a 0.");
        }
        nuevosDetalles.numero_fundas_colocadas_real = real;
      }
    }

    if (tipoCodigo === "maleza" && nuevosDetalles.metodo !== undefined) {
      nuevosDetalles.metodo = normalizarMetodoMaleza(nuevosDetalles.metodo);
      delete nuevosDetalles.altura_corte_cm;
    }

    if (tipoCodigo === "cosecha") {
      tarea.detalles = sanitizarDetallesCosecha(nuevosDetalles);
    } else {
      // Guardar el JSON actualizado
      tarea.detalles = nuevosDetalles;
    }

    // 3. Cerrar Tarea
    const ahora = new Date();
    tarea.fecha_fin_real = ahora;
    if(!tarea.fecha_inicio_real) tarea.fecha_inicio_real = ahora;
    
    // Calcular duración en minutos
    const diffMs = ahora - new Date(tarea.fecha_inicio_real);
    tarea.duracion_real_min = Math.max(0, Math.round(diffMs / 60000));
    
    tarea.estado = "Completada";
    
    await tarea.save({ transaction: t });

    await models.TareaEstado.create({
      tarea_id: tarea.id,
      estado: "Completada",
      usuario_id: currentUser.sub,
      comentario: comentario || "Completado",
      fecha: ahora
    }, { transaction: t });
  });

  // ✅ NOTIFICAR AL CREADOR cuando se completa
  const quien = await getNombreUsuario(currentUser.sub);
  const ref = {
    tarea_id: tareaId,
    lote_id: tarea.lote_id,
    cosecha_id: tarea.cosecha_id,
    actor_id: currentUser.sub,
  };
  const taskContext = buildTaskNotificationContext(tarea);

  await notifs.crearYEmitir(io, tarea.creador_id, {
    tipo: "Tarea",
    titulo: "Tarea completada",
    mensaje: `La tarea "${taskContext.nombreTarea}"${taskContext.loteSuffix} fue marcada como COMPLETADA por ${quien}.`,
    referencia: ref,
    actor_id: currentUser.sub,
    prioridad: "Info",
  });


  emitTarea(io, tareaId, "estado", { estado: "Completada" });
  return await exports.obtenerTarea(currentUser, tareaId);
};

// =====================================================================
// ✅ VERIFICAR TAREA (Consumo Definitivo de Inventario + Actualización Final)
// =====================================================================
exports.verificarTarea = async (currentUser, tareaId, body, io) => {
  if (!["Propietario", "Tecnico"].includes(currentUser.role)) throw forbidden();
  
  const { comentario, detalle, items: itemsReal = [] } = body || {};
  let tarea = null;
  let tipoCodigo = "";
  let inventarioResultado = null;
  let produccionResultado = null;
  let verificacionAplicada = false;

  await sequelize.transaction(async (t) => {
    tarea = await models.Tarea.findByPk(tareaId, {
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    if (!tarea) throw notFound("Tarea no encontrada");

    const [tipoActividad, lote] = await Promise.all([
      models.TipoActividad.findByPk(tarea.tipo_id, {
        attributes: ["codigo", "nombre"],
        transaction: t,
      }),
      models.Lote.findByPk(tarea.lote_id, {
        attributes: ["id", "nombre"],
        transaction: t,
      }),
    ]);
    tarea.TipoActividad = tipoActividad;
    tarea.Lote = lote;

    tipoCodigo = String(tarea.TipoActividad?.codigo || "").toLowerCase();
    if (tarea.estado === "Verificada") {
      if (tipoCodigo === "cosecha") {
        produccionResultado = await prodService.crearProduccionDesdeTarea(tarea.id, {
          transaction: t,
        });
      }
      return;
    }

    if (tarea.estado !== "Completada") {
      throw badRequest("La tarea debe estar Completada para verificar.");
    }

    // 1. Guardar ajustes finales de insumos desde modal de verificación
    if (Array.isArray(itemsReal) && itemsReal.length > 0) {
      for (const itemInput of itemsReal) {
        const whereItem = itemInput?.id
          ? { id: Number(itemInput.id), tarea_id: tareaId }
          : { item_id: Number(itemInput?.item_id), tarea_id: tareaId };

        const tareaItem = await models.TareaItem.findOne({
          where: whereItem,
          transaction: t,
          lock: t.LOCK.UPDATE,
        });
        if (!tareaItem) continue;

        if (itemInput?.cantidad_real !== undefined && itemInput?.cantidad_real !== null) {
          const cantidadReal = Number(itemInput.cantidad_real);
          if (!Number.isFinite(cantidadReal) || cantidadReal < 0) {
            throw badRequest("cantidad_real inválida en verificación");
          }
          tareaItem.cantidad_real = cantidadReal;
        }

        await tareaItem.save({ transaction: t });
      }
    }

    // 2. Actualizar detalles finales.
    if (detalle && Object.keys(detalle).length > 0) {
        const detallesActuales = tarea.detalles || {};
        const nuevosDetalles = { ...detallesActuales, ...detalle };

        if (tipoCodigo === "maleza" && nuevosDetalles.metodo !== undefined) {
          nuevosDetalles.metodo = normalizarMetodoMaleza(nuevosDetalles.metodo);
          delete nuevosDetalles.altura_corte_cm;
        }

        if (tipoCodigo === "cosecha") {
          tarea.detalles = sanitizarDetallesCosecha(nuevosDetalles);
        } else {
          tarea.detalles = nuevosDetalles;
        }
    }

    // 3. Confirmar consumo contra Inventario V2.
    const reservas = await models.ReservaInventario.findAll({
      where: { tarea_id: tareaId },
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    const reservaPorTareaItem = new Map(
      reservas
        .filter((reserva) => Number(reserva.tarea_item_id || 0) > 0)
        .map((reserva) => [Number(reserva.tarea_item_id), reserva])
    );
    const reservaPorItem = new Map(reservas.map((reserva) => [Number(reserva.item_id), reserva]));

    const itemsTarea = await models.TareaItem.findAll({
      where: { tarea_id: tareaId },
      transaction: t,
      lock: t.LOCK.UPDATE,
    });

    const confirmaciones = [];
    for (const tareaItem of itemsTarea) {
      const cantidadConfirmada = Number(tareaItem.cantidad_real) > 0
        ? Number(tareaItem.cantidad_real)
        : Number(tareaItem.cantidad_planificada);
      const reserva = reservaPorTareaItem.get(Number(tareaItem.id)) || reservaPorItem.get(Number(tareaItem.item_id));

      if (!reserva) {
        if (tareaItem.categoria === "Insumo" && cantidadConfirmada > 0) {
          inventarioResultado = {
            resultado_global: "MANUAL_REQUIRED",
            consumo_id: null,
            movimiento_id: null,
            cantidad_confirmada: "0.000",
            cantidad_liberada: "0.000",
            incidencias: [{
              tipo: "RESERVA_REQUERIDA",
              tarea_item_id: tareaItem.id,
              item_id: tareaItem.item_id,
              mensaje: "La tarea tiene consumo sin reserva previa en Inventario V2",
            }],
            detalle: [],
          };
          return;
        }
        continue;
      }

      confirmaciones.push({
        reserva_id: reserva.id,
        cantidad_consumida_confirmada: Math.max(0, cantidadConfirmada),
      });
    }

    if (confirmaciones.length > 0) {
      inventarioResultado = await invService.confirmarConsumoTarea({
        tarea_id: tareaId,
        items: confirmaciones,
        actor: currentUser,
      }, { transaction: t });

      if (inventarioResultado.resultado_global !== "CONFIRMADO") {
        return;
      }
    }

    // 4. Cambiar estado a Verificada.
    tarea.estado = "Verificada";
    await tarea.save({ transaction: t });

    await models.TareaEstado.create({
      tarea_id: tarea.id,
      estado: "Verificada",
      usuario_id: currentUser.sub,
      comentario,
      fecha: new Date()
    }, { transaction: t });

    if (tipoCodigo === "cosecha") {
      produccionResultado = await prodService.crearProduccionDesdeTarea(tarea.id, {
        transaction: t,
      });
    }
    verificacionAplicada = true;
  });
  if (inventarioResultado && inventarioResultado.resultado_global !== "CONFIRMADO") {
    return inventarioResultado;
  }
  if (!tarea) throw notFound("Tarea no encontrada");
  if (!verificacionAplicada) {
    return await exports.obtenerTarea(currentUser, tareaId);
  }
  const asignados = await getAsignadosIds(tareaId);
  const destinatarios = uniqIds([tarea.creador_id, ...asignados]);

  const quien = await getNombreUsuario(currentUser.sub);
  const ref = {
    tarea_id: tareaId,
    lote_id: tarea.lote_id,
    cosecha_id: tarea.cosecha_id,
    actor_id: currentUser.sub,
  };
  const taskContext = buildTaskNotificationContext(tarea);

  for (const uid of destinatarios) {
    await notifs.crearYEmitir(io, uid, {
      tipo: "Tarea",
      titulo: "Tarea verificada",
      mensaje: `La tarea "${taskContext.nombreTarea}"${taskContext.loteSuffix} fue VERIFICADA por ${quien}.`,
      referencia: ref,
      actor_id: currentUser.sub,
      prioridad: "Info",
    });
  }


  emitTarea(io, tareaId, "estado", { estado: "Verificada" });
  const out = await exports.obtenerTarea(currentUser, tareaId);
  if (produccionResultado) {
    out.produccion = produccionResultado.producciones;
  }
  return out;
};
// =====================================================================
// 🔍 CONSULTAS (Lectura y Mapeo DTO)
// =====================================================================

/**
 * 3. OBTENER TAREA (DETALLE)
 * Muestra la información jerárquica completa: Finca -> Lote -> Cosecha.
 */
exports.obtenerTarea = async (currentUser, id) => {
  await assertTaskResourceAccess({
    tareaId: id,
    userId: currentUser.sub,
    userRole: currentUser.role,
  });

  const tarea = await models.Tarea.findByPk(id, {
    include: [
      { model: models.TipoActividad },
      { 
        model: models.Lote, 
        attributes: ["id", "nombre", "finca_id"],
        include: [{ 
          model: models.Finca, 
          as: 'finca', 
          attributes: ["id", "nombre", "ubicacion"] 
        }] 
      },
      { model: models.Cosecha, attributes: ["id", "nombre", "codigo"] },
      { model: models.PeriodoCosecha, attributes: ["id", "nombre"] },
      { model: models.Usuario, as: "Creador", attributes: ["id", "nombres", "apellidos"] },
      { 
        model: models.TareaAsignacion, 
        include: [{ model: models.Usuario, attributes: ["id", "nombres", "apellidos", "tipo"] }] 
      },
      { 
        model: models.TareaItem,
        include: [
          { model: models.InventarioItem, attributes: ["id", "nombre", "categoria"] },
          { model: models.Unidad, attributes: ["codigo"] }
        ]
      },
      { 
        model: models.TareaEstado, 
        include: [{ model: models.Usuario, attributes: ["nombres", "apellidos"] }] 
      },
      {
        model: models.Novedad,
        include: [{ model: models.Usuario, attributes: ["nombres", "apellidos"] }]
      }
    ]
  });

  if (!tarea) return null;

  const json = tarea.toJSON();
  const tipoCodigo = json.TipoActividad?.codigo.toLowerCase();

  const response = {
    ...json,
    metodologia: json.descripcion ?? null,
    // Atributos de ubicación simplificados para el Frontend
    finca_nombre: json.Lote?.finca?.nombre, // 🔹 Nombre de la finca origen
    lote_nombre: json.Lote?.nombre,
    cosecha_nombre: json.Cosecha?.nombre,
    creador: json.Creador ? { nombre: `${json.Creador.nombres} ${json.Creador.apellidos}` } : null,
    asignaciones: json.TareaAsignacions.map(a => ({
      id: a.id,
      usuario: { 
        id: a.Usuario.id, 
        nombre: `${a.Usuario.nombres} ${a.Usuario.apellidos}`, 
        tipo: a.Usuario.tipo 
      },
      rol_en_tarea: a.rol_en_tarea
    })),
    items: json.TareaItems.map(i => ({
      id: i.id,
      item_id: i.item_id,
      nombre: i.InventarioItem?.nombre,
      categoria: i.categoria,
      unidad: i.Unidad?.codigo,
      cantidad_planificada: i.cantidad_planificada,
      cantidad_real: i.cantidad_real
    })),
    estados: json.TareaEstados.map(e => ({
      estado: e.estado,
      fecha: e.fecha,
      comentario: e.comentario,
      usuario: e.Usuario ? { nombre: `${e.Usuario.nombres} ${e.Usuario.apellidos}` } : null
    })),
    novedades: json.Novedads
  };

  // Mapeo dinámico del JSONB según tipo de actividad
  if (tipoCodigo) {
    response[tipoCodigo] = {
      id: tarea.id,
      ...normalizarDetalleParaRespuesta(tipoCodigo, tarea.detalles)
    };
  }

  response.produccion = (await prodService.listarProduccionPorTarea(id)).producciones;

  return response;
};

// backend/src/modules/tareas/tareas.service.js

/**
 * 2. LISTAR TAREAS
 * Filtros + paginación consistentes para frontend/backend.
 */
exports.listarTareas = async (currentUser, query = {}) => {
  const {
    finca_id,
    lote_id,
    estado,
    asignadoA,
    tipo_codigo,
    fecha_rango,
  } = query;

  const pageRaw = Number(query.page ?? 1);
  const limitRaw = Number(query.limit ?? query.pageSize ?? 10);
  const page = Number.isFinite(pageRaw) && pageRaw > 0 ? Math.trunc(pageRaw) : 1;
  const limit = Math.min(100, Number.isFinite(limitRaw) && limitRaw > 0 ? Math.trunc(limitRaw) : 10);
  const offset = (page - 1) * limit;
  const scopedFincaIds = await listScopedFincaIds(currentUser);

  if (!scopedFincaIds.length) {
    return {
      data: [],
      total: 0,
      page,
      limit,
      totalPages: 1,
    };
  }
  if (finca_id && !scopedFincaIds.includes(Number(finca_id))) {
    throw forbidden("No tienes acceso a la finca filtrada");
  }

  const where = {};
  if (lote_id) where.lote_id = Number(lote_id);
  if (estado) where.estado = estado;

  // Compatibilidad: acepta fecha_desde/fecha_hasta y alias viejos desde/hasta
  let fechaDesde = query.fecha_desde || query.desde || null;
  let fechaHasta = query.fecha_hasta || query.hasta || null;

  // Filtro semántico de frontend (fecha_rango)
  if ((!fechaDesde && !fechaHasta) && fecha_rango) {
    const ahora = new Date();
    const inicioHoy = new Date(ahora);
    inicioHoy.setHours(0, 0, 0, 0);
    const finHoy = new Date(ahora);
    finHoy.setHours(23, 59, 59, 999);

    if (fecha_rango === "hoy_atrasadas") {
      fechaHasta = finHoy.toISOString();
    } else if (fecha_rango === "proximos_7") {
      const fin = new Date(inicioHoy);
      fin.setDate(fin.getDate() + 7);
      fin.setHours(23, 59, 59, 999);
      fechaDesde = inicioHoy.toISOString();
      fechaHasta = fin.toISOString();
    } else if (fecha_rango === "ultimos_30") {
      const inicio = new Date(inicioHoy);
      inicio.setDate(inicio.getDate() - 30);
      fechaDesde = inicio.toISOString();
      fechaHasta = finHoy.toISOString();
    }
  }

  // Requerimiento: filtrar por rango de fecha de creación
  if (fechaDesde && fechaHasta) {
    where.created_at = { [Op.between]: [fechaDesde, fechaHasta] };
  } else if (fechaDesde) {
    where.created_at = { [Op.gte]: fechaDesde };
  } else if (fechaHasta) {
    where.created_at = { [Op.lte]: fechaHasta };
  }

  const includeTipoBase = {
    model: models.TipoActividad,
    attributes: ["id", "nombre", "codigo"],
    required: !!tipo_codigo,
    ...(tipo_codigo ? { where: { codigo: tipo_codigo } } : {}),
  };

  const includeLoteBase = {
    model: models.Lote,
    attributes: ["id", "nombre", "finca_id"],
    include: [
      {
        model: models.Finca,
        as: "finca",
        attributes: ["id", "nombre"],
      },
    ],
    where: {
      finca_id: finca_id ? Number(finca_id) : { [Op.in]: scopedFincaIds },
    },
    required: true,
  };

  const includeAsignacionBase = {
    model: models.TareaAsignacion,
    required: false,
  };

  if (currentUser.role === "Trabajador" || query.soloMias) {
    includeAsignacionBase.where = { usuario_id: Number(currentUser.sub) };
    includeAsignacionBase.required = true;
  } else if (asignadoA) {
    includeAsignacionBase.where = { usuario_id: Number(asignadoA) };
    includeAsignacionBase.required = true;
  }

  const buildIncludes = () => ([
    { ...includeTipoBase },
    {
      ...includeLoteBase,
      include: includeLoteBase.include.map((i) => ({ ...i })),
    },
    { model: models.Cosecha, attributes: ["id", "nombre", "codigo"] },
    { ...includeAsignacionBase },
  ]);

  // Conteo total con los mismos filtros
  const totalCount = await models.Tarea.count({
    where,
    include: buildIncludes(),
    distinct: true,
  });

  // Query paginada
  const rows = await models.Tarea.findAll({
    where,
    include: buildIncludes(),
    order: [["created_at", "DESC"], ["id", "DESC"]],
    limit,
    offset,
    distinct: true,
  });

  return {
    data: rows.map((t) => {
      const j = t.toJSON();
      return {
        id: j.id,
        titulo: j.titulo,
        finca: j.Lote?.finca?.nombre,
        finca_id: j.Lote?.finca?.id,
        lote: j.Lote?.nombre,
        tipo: mapTipoNombre(j.TipoActividad?.codigo, j.TipoActividad?.nombre),
        tipo_codigo: j.TipoActividad?.codigo,
        cosecha: j.Cosecha?.nombre,
        fecha_programada: j.fecha_programada,
        created_at: j.created_at,
        estado: j.estado,
        asignados_count: j.TareaAsignacions?.length || 0,
      };
    }),
    total: totalCount,
    page,
    limit,
  };
};

// backend/src/modules/tareas/tareas.service.js

exports.resumenTareas = async (currentUser, query) => {
    // 1. Traemos todas las tareas por páginas para respetar límite máximo
    const batchLimit = 100;
    let page = 1;
    let total = 0;
    let tareas = [];

    while (true) {
      const chunk = await exports.listarTareas(currentUser, { ...query, page, limit: batchLimit });
      total = chunk.total || 0;
      tareas = tareas.concat(chunk.data || []);
      if (tareas.length >= total || (chunk.data || []).length === 0) break;
      page += 1;
    }

    // 2. Inicializamos contadores con TODAS las claves plurales que usa el frontend
    const statsEstado = { 
        Pendientes: 0, 
        Asignadas: 0,    // ✅ ¡Esto faltaba! Por eso no sumaba
        En_Progreso: 0,  // Clave especial
        Completadas: 0, 
        Verificadas: 0, 
        Canceladas: 0 
    };
    
    const statsFinca = {};

    tareas.forEach(t => {
        // --- A. Normalizar estado (Singular DB -> Plural Frontend) ---
        let key = t.estado; 
        if (key === 'Pendiente') key = 'Pendientes';
        else if (key === 'Asignada') key = 'Asignadas';
        else if (key === 'En progreso') key = 'En_Progreso';
        else if (key === 'Completada') key = 'Completadas';
        else if (key === 'Verificada') key = 'Verificadas';
        else if (key === 'Cancelada') key = 'Canceladas';

        // Sumar si la clave es válida
        if (statsEstado[key] !== undefined) {
            statsEstado[key]++;
        }

        // --- B. Conteo por Finca (Para los Tabs) ---
        if (t.finca_id) {
            if (!statsFinca[t.finca_id]) {
                statsFinca[t.finca_id] = { nombre: t.finca, total: 0, listas: 0 };
            }
            statsFinca[t.finca_id].total++;
            // Consideramos "listas" como avance real (Completada o Verificada)
            if (['Completada', 'Verificada'].includes(t.estado)) {
                statsFinca[t.finca_id].listas++;
            }
        }
    });

    return { 
        total, 
        porGrupo: statsEstado, // ✅ Ahora incluye 'Asignadas' con su valor correcto
        porFinca: statsFinca 
    };
};


// ... Cancelar Tarea (Actualizar estado y cancelar reservas implícitas)
exports.cancelarTarea = async (currentUser, id, body, io) => {
  const tarea = await models.Tarea.findByPk(id, {
    include: [
      { model: models.TipoActividad, attributes: ["codigo", "nombre"] },
      { model: models.Lote, attributes: ["id", "nombre"] },
    ],
  });
  if (!tarea) throw notFound();
  if (tarea.estado === "Verificada") throw badRequest("No se puede cancelar una tarea ya verificada.");

  await sequelize.transaction(async (t) => {
    tarea.estado = "Cancelada";
    await tarea.save({ transaction: t });

    await models.TareaEstado.create({
      tarea_id: tarea.id,
      estado: "Cancelada",
      usuario_id: currentUser.sub,
      comentario: body.motivo || "Cancelada manualmente",
      fecha: new Date()
    }, { transaction: t });

    await invService.cancelarReservasDeTarea({
      tarea_id: tarea.id,
      actor: currentUser,
    }, { transaction: t });
  });

  if (io) emitTarea(io, id, "estado", { estado: "Cancelada" });

  // ✅ NOTIFICACIONES
  const propietarios = await getPropietariosIds();
  const asignados = await getAsignadosIds(id);

  const destinatarios = uniqIds([
    ...propietarios,
    tarea.creador_id,
    ...asignados
  ]);

  const quien = await getNombreUsuario(currentUser.sub);
  const ref = {
    tarea_id: id,
    lote_id: tarea.lote_id,
    cosecha_id: tarea.cosecha_id,
    actor_id: currentUser.sub,
  };
  const taskContext = buildTaskNotificationContext(tarea);

  for (const uid of destinatarios) {
    await notifs.crearYEmitir(io, uid, {
      tipo: "Tarea",
      titulo: "Tarea cancelada",
      mensaje: `La tarea "${taskContext.nombreTarea}"${taskContext.loteSuffix} fue cancelada por ${quien}. Motivo: ${body.motivo || "Sin motivo"}.`,
      referencia: ref,
      actor_id: currentUser.sub,
      prioridad: "Alerta",
    });
  }

  return { ok: true, id };
};



exports.asignarUsuarios = async (currentUser, tareaId, body, io) => {
  return await exports.actualizarAsignaciones(currentUser, tareaId, body, io);
};

exports.configurarItems = async (tareaId, items, user, io) => {
  if (!["Propietario", "Tecnico"].includes(user?.role)) {
    throw forbidden("No autorizado para configurar items de la tarea");
  }

  const tarea = await models.Tarea.findByPk(tareaId, { attributes: ["id", "estado"] });
  if (!tarea) throw notFound("Tarea no encontrada");

  if (!Array.isArray(items)) {
    throw badRequest("items debe ser un arreglo");
  }

  const normalizados = items.map((raw, idx) => {
    const inventarioId = Number(raw?.inventario_id ?? raw?.item_id);
    const cantidadEstimada = Number(raw?.cantidad_estimada ?? raw?.cantidad_planificada);

    if (!Number.isInteger(inventarioId) || inventarioId <= 0) {
      throw badRequest(`inventario_id inválido en la posición ${idx + 1}`);
    }

    if (!Number.isFinite(cantidadEstimada) || cantidadEstimada <= 0) {
      throw badRequest(`cantidad_estimada debe ser mayor a 0 para inventario_id ${inventarioId}`);
    }

    return {
      inventario_id: inventarioId,
      cantidad_estimada: cantidadEstimada,
      idx,
    };
  });

  const inventarioIds = normalizados.map((i) => i.inventario_id);
  const idsUnicos = [...new Set(inventarioIds)];

  if (idsUnicos.length !== inventarioIds.length) {
    throw badRequest("No se permiten items de inventario duplicados en la misma tarea");
  }

  const inventarioItems = idsUnicos.length
    ? await models.InventarioItem.findAll({
        where: { id: idsUnicos },
        attributes: ["id", "categoria", "unidad_id"],
      })
    : [];

  const inventarioMap = new Map(inventarioItems.map((it) => [Number(it.id), it]));
  const faltantes = idsUnicos.filter((id) => !inventarioMap.has(Number(id)));
  if (faltantes.length) {
    throw badRequest(`Inventario no existe para id(s): ${faltantes.join(", ")}`);
  }

  let inventarioReserva = null;
  await sequelize.transaction(async (t) => {
    await invService.cancelarReservasDeTarea({
      tarea_id: tareaId,
      actor: user,
    }, { transaction: t });

    await models.TareaItem.destroy({
      where: { tarea_id: tareaId },
      transaction: t,
    });

    if (!normalizados.length) return;

    const payload = normalizados.map((it) => {
      const inventario = inventarioMap.get(Number(it.inventario_id));
      return {
        tarea_id: tareaId,
        item_id: inventario.id,
        categoria: inventario.categoria,
        unidad_id: inventario.unidad_id,
        cantidad_planificada: it.cantidad_estimada,
        cantidad_real: 0,
        idx: it.idx,
      };
    });

    await models.TareaItem.bulkCreate(payload, { transaction: t });
    inventarioReserva = await intentarReservarInventarioParaTarea({
      tareaId,
      actor: user,
      estadoTarea: tarea.estado,
      transaction: t,
    });
  });

  const guardados = await models.TareaItem.findAll({
    where: { tarea_id: tareaId },
    include: [
      { model: models.InventarioItem, attributes: ["id", "nombre", "categoria"] },
      { model: models.Unidad, attributes: ["id", "codigo", "nombre"] },
    ],
    order: [["idx", "ASC"], ["id", "ASC"]],
  });

  const response = {
    tarea_id: tareaId,
    inventario_reserva: inventarioReserva,
    items: guardados.map((it) => ({
      id: it.id,
      inventario_id: it.item_id,
      item_id: it.item_id,
      nombre: it.InventarioItem?.nombre || null,
      categoria: it.categoria,
      unidad: it.Unidad?.codigo || null,
      cantidad_estimada: Number(it.cantidad_planificada),
      cantidad_planificada: Number(it.cantidad_planificada),
    })),
  };

  emitTarea(io, tareaId, "insumos", { tareaId });
  return response;
};




exports.crearNovedad = async (currentUser, tareaId, body, io) => {
    await assertTaskResourceAccess({
      tareaId,
      userId: currentUser.sub,
      userRole: currentUser.role,
    });

    const texto = String(body?.texto || "").trim();
    if (!texto) throw badRequest("El texto de la novedad es obligatorio");

    const nov = await models.Novedad.create({
        tarea_id: tareaId,
        autor_id: currentUser.sub,
        texto
    });

    const novConAutor = await models.Novedad.findByPk(nov.id, {
      include: [{ model: models.Usuario, attributes: ["id", "nombres", "apellidos"] }],
    });

    const dto = mapNovedadDTO(novConAutor || nov);
    emitTarea(io, tareaId, "novedad", { novedad: dto });
    return dto;
};

exports.listarNovedades = async (currentUser, tareaId) => {
    await assertTaskResourceAccess({
      tareaId,
      userId: currentUser.sub,
      userRole: currentUser.role,
    });

    const rows = await models.Novedad.findAll({
      where: { tarea_id: tareaId },
      include: [{ model: models.Usuario, attributes: ["id", "nombres", "apellidos"] }],
      order: [["created_at", "DESC"]],
    });
    return rows.map(mapNovedadDTO);
};

exports.actualizarDetalles = async (currentUser, tareaId, body, io) => {
  await assertTaskResourceAccess({
    tareaId,
    userId: currentUser.sub,
    userRole: currentUser.role,
  });

  const tarea = await models.Tarea.findByPk(tareaId, {
    include: [
      { model: models.TipoActividad, attributes: ["codigo", "nombre"] },
      { model: models.Lote, attributes: ["id", "nombre"] },
    ],
  });
  if (!tarea) throw notFound();
  const tipoCodigo = String(tarea.TipoActividad?.codigo || "").toLowerCase();

  // 1. Validación de Estado y Permisos
  if (["Verificada", "Cancelada"].includes(tarea.estado)) {
      throw badRequest("No se puede editar una tarea verificada o cancelada.");
  }
  const detallesAnteriores = tarea.detalles || {};
  let mensajesBitacora = [];

  // 2. Detección de Cambios (dominio simplificado para cosecha)
  if (tipoCodigo === "cosecha" && body.clasificacion) {
      const prev = sanitizarDetallesCosecha(detallesAnteriores).clasificacion;
      const next = sanitizarDetallesCosecha({ ...detallesAnteriores, ...body }).clasificacion;
      if (
        Number(prev.exportacion) !== Number(next.exportacion) ||
        Number(prev.nacional) !== Number(next.nacional) ||
        Number(prev.rechazo) !== Number(next.rechazo)
      ) {
        mensajesBitacora.push(
          `Clasificacion actualizada (Exp: ${prev.exportacion} -> ${next.exportacion}, Nac: ${prev.nacional} -> ${next.nacional}, Rech: ${prev.rechazo} -> ${next.rechazo})`
        );
      }
  }

  await sequelize.transaction(async (t) => {
      // Merge profundo
      const nuevosDetalles = { ...detallesAnteriores, ...body };

      if (tipoCodigo === "maleza" && nuevosDetalles.metodo !== undefined) {
          nuevosDetalles.metodo = normalizarMetodoMaleza(nuevosDetalles.metodo);
          delete nuevosDetalles.altura_corte_cm;
      }

      if (tipoCodigo === "cosecha") {
          tarea.detalles = sanitizarDetallesCosecha(nuevosDetalles);
      } else {
          tarea.detalles = nuevosDetalles;
      }
      await tarea.save({ transaction: t });

      // Guardar Logs
      if (mensajesBitacora.length > 0) {
          await models.TareaEstado.create({ 
              tarea_id: tarea.id,
              estado: tarea.estado, 
              usuario_id: currentUser.sub,
              comentario: mensajesBitacora.join(". "),
              fecha: new Date()
          }, { transaction: t });
      }
  });

  // Notificar al socket para refrescar UI en tiempo real
  if (io) emitTarea(io, tareaId, "detalles", { tareaId });

  return await exports.obtenerTarea(currentUser, tareaId);
};
// --- Helpers Internos ---

async function crearItemsTarea(t, tareaId, items) {
  const records = [];
  for (const it of items) {
    const itemDB = await models.InventarioItem.findByPk(it.item_id, { transaction: t });
    if (!itemDB) continue;
    
    // Buscar unidad si viene código
    let unidadId = it.unidad_id;
    if (!unidadId && it.unidad_codigo) {
        const u = await models.Unidad.findOne({ where: { codigo: it.unidad_codigo }, transaction: t });
        if (u) unidadId = u.id;
    }

    records.push({
      tarea_id: tareaId,
      item_id: itemDB.id,
      categoria: itemDB.categoria, // 'Insumo', 'Herramienta'
      unidad_id: unidadId || itemDB.unidad_id,
      cantidad_planificada: Number(it.cantidad_planificada),
      cantidad_real: 0
    });
  }
  await models.TareaItem.bulkCreate(records, { transaction: t });
}

// Export interno para pruebas de estabilizacion del dominio cosecha.
exports._sanitizarDetallesCosecha = sanitizarDetallesCosecha;
exports._parseFechaProgramada = parseFechaProgramada;
