const { models, sequelize } = require("../../db");
const { Op } = require("sequelize");
const notifs = require("../notificaciones/notificaciones.service");
const {
  assertCurrentUserCanOperateFinca,
  assertFincaScope,
  assertLoteOperable,
  badRequest,
  conflict,
  listScopedFincaIds,
  loadLoteById,
} = require("../fincas/fincaScope.service");

async function emitLoteNotification(title, mensaje, lote, prioridad = "Info") {
  await notifs.crearParaRoles(["Propietario", "Tecnico"], {
    tipo: "General",
    titulo: title,
    mensaje,
    referencia: { lote_id: lote.id, finca_id: lote.finca_id },
    prioridad,
  });
}

function mapLote(lote) {
  return lote.toJSON ? lote.toJSON() : lote;
}

exports.crearLote = async (currentUser, data = {}) => {
  const { nombre, superficie_ha, numero_plantas, fecha_siembra, estado, finca_id } = data;
  if (!nombre) throw badRequest("El nombre del lote es obligatorio");
  if (!finca_id) throw badRequest("Debe asignar el lote a una finca (finca_id)");

  const finca = await assertCurrentUserCanOperateFinca(currentUser, finca_id);

  try {
    const lote = await models.Lote.create({
      nombre: String(nombre).trim(),
      finca_id: finca.id,
      superficie_ha: superficie_ha ?? 0,
      numero_plantas: numero_plantas ?? 0,
      fecha_siembra: fecha_siembra || null,
      estado: estado || "Activo",
    });

    await emitLoteNotification(
      "Nuevo lote creado",
      `Se creó el lote "${lote.nombre}" en ${finca.nombre}.`,
      lote
    );

    return mapLote(lote);
  } catch (error) {
    if (error?.name === "SequelizeUniqueConstraintError") {
      throw conflict("Ya existe un lote con ese nombre en esta finca");
    }
    throw error;
  }
};

exports.listarLotes = async (currentUser) => {
  const scopedIds = await listScopedFincaIds(currentUser);
  const where = scopedIds.length ? { finca_id: { [Op.in]: scopedIds } } : undefined;

  const list = await models.Lote.findAll({
    where,
    include: [{ model: models.Finca, as: "finca", attributes: ["id", "nombre", "estado"] }],
    order: [["created_at", "DESC"]],
  });

  return list.map(mapLote);
};

exports.obtenerLote = async (currentUser, id, opts = {}) => {
  const { incluirTareas = false, page = 1, limit = 15, filtro } = opts;
  const lote = await loadLoteById(id, { includeFinca: true });
  await assertFincaScope(currentUser, lote.finca_id);

  const loteJson = lote.toJSON();
  const estadosAgg = await models.Tarea.findAll({
    attributes: [
      "estado",
      [sequelize.fn("COUNT", sequelize.col("*")), "total"],
    ],
    where: { lote_id: id },
    group: ["estado"],
  });

  const byEstado = {};
  estadosAgg.forEach((row) => {
    byEstado[row.estado] = Number(row.get("total"));
  });

  const resumenTareas = {
    total: Object.values(byEstado).reduce((acc, value) => acc + value, 0),
    pendientes: (byEstado.Pendiente || 0) + (byEstado.Asignada || 0),
    en_progreso: byEstado["En progreso"] || 0,
    completadas: byEstado.Completada || 0,
    verificadas: byEstado.Verificada || 0,
    canceladas: byEstado.Cancelada || 0,
  };

  if (!incluirTareas) {
    return { ...loteJson, resumenTareas };
  }

  const whereTareas = { lote_id: id };
  if (filtro) {
    switch (filtro) {
      case "Pendientes":
        whereTareas.estado = { [Op.in]: ["Pendiente", "Asignada"] };
        break;
      case "En progreso":
        whereTareas.estado = { [Op.or]: ["En progreso", "En Progreso"] };
        break;
      case "Completadas":
        whereTareas.estado = "Completada";
        break;
      case "Verificadas":
        whereTareas.estado = "Verificada";
        break;
      case "Canceladas":
        whereTareas.estado = "Cancelada";
        break;
      default:
        break;
    }
  }

  const offset = (page - 1) * limit;
  const { rows, count } = await models.Tarea.findAndCountAll({
    where: whereTareas,
    include: [
      { model: models.TipoActividad, attributes: ["codigo", "nombre"] },
      { model: models.Lote, attributes: ["id", "nombre"] },
      {
        model: models.TareaAsignacion,
        include: [{ model: models.Usuario, attributes: ["id", "nombres", "apellidos"] }],
      },
    ],
    order: [["fecha_programada", "ASC"]],
    limit,
    offset,
  });

  const tareasDTO = rows.map((tarea) => {
    const json = tarea.toJSON();
    const asignados = (json.TareaAsignacions || []).map((asignacion) => {
      const usuario = asignacion.Usuario;
      return {
        id: usuario ? usuario.id : asignacion.id,
        nombreCompleto: usuario ? `${usuario.nombres} ${usuario.apellidos}` : "Usuario Desconocido",
        rol: asignacion.rol_en_tarea,
      };
    });

    return {
      id: json.id,
      tipo: json.TipoActividad?.nombre || json.tipo_codigo,
      titulo: json.titulo,
      lote: json.Lote?.nombre,
      estado: json.estado,
      fecha_programada: json.fecha_programada,
      asignados,
    };
  });

  return {
    ...loteJson,
    tareas: {
      rows: tareasDTO,
      count,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(count / limit)),
    },
    resumenTareas,
  };
};

exports.cambiarEstadoLote = async (currentUser, id) => {
  const lote = await loadLoteById(id, { includeFinca: true });
  await assertFincaScope(currentUser, lote.finca_id);

  const nuevoEstado = lote.estado === "Activo" ? "Inactivo" : "Activo";
  if (nuevoEstado === "Activo") {
    await assertCurrentUserCanOperateFinca(currentUser, lote.finca_id);
  }

  lote.estado = nuevoEstado;
  await lote.save();

  if (nuevoEstado === "Inactivo") {
    await emitLoteNotification(
      "Lote deshabilitado",
      `El lote "${lote.nombre}" fue marcado como Inactivo.`,
      lote,
      "Alerta"
    );
  } else {
    await emitLoteNotification(
      "Lote habilitado",
      `El lote "${lote.nombre}" fue marcado como Activo.`,
      lote
    );
  }

  return mapLote(lote);
};

exports.editarLote = async (currentUser, id, data = {}) => {
  const lote = await loadLoteById(id, { includeFinca: true });
  await assertFincaScope(currentUser, lote.finca_id);

  const fields = ["nombre", "superficie_ha", "numero_plantas", "fecha_siembra", "estado"];
  const antes = {};
  for (const field of fields) antes[field] = lote[field];

  for (const field of fields) {
    if (field in data) lote[field] = data[field];
  }

  if (lote.estado === "Activo") {
    await assertCurrentUserCanOperateFinca(currentUser, lote.finca_id);
  }

  try {
    await lote.save();
    const cambios = fields.filter((field) => antes[field] !== lote[field]);

    if (cambios.length > 0) {
      const listaCambios = cambios
        .map((field) => {
          const etiqueta = {
            nombre: "Nombre",
            superficie_ha: "Superficie (ha)",
            numero_plantas: "N° Plantas",
            fecha_siembra: "Fecha de siembra",
            estado: "Estado",
          }[field] || field;
          return `${etiqueta}: "${antes[field] ?? "-"}" → "${lote[field] ?? "-"}"`;
        })
        .join(" | ");

      await emitLoteNotification(
        "Lote actualizado",
        `Se modificó la información del lote "${lote.nombre}". ${listaCambios}`,
        lote
      );
    }

    return mapLote(lote);
  } catch (error) {
    if (error?.name === "SequelizeUniqueConstraintError") {
      throw conflict("Ya existe un lote con ese nombre en esta finca");
    }
    throw error;
  }
};

exports.assertOperable = assertLoteOperable;
