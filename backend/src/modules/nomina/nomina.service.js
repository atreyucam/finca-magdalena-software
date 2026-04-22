const { Op } = require("sequelize");
const { models, sequelize } = require("../../db");
const tesoreriaService = require("../tesoreria/tesoreria.service");
const { listScopedFincaIds } = require("../fincas/fincaScope.service");
const {
  badRequest,
  notFound,
  conflict,
  CRITERIO_ACTIVIDAD_VALIDA_NOMINA,
  normalizeText,
  roundMoney,
  moneyString,
  asPositiveInteger,
  asNonNegativeMoney,
  parseWeeklyRange,
  buildActividadValidaNominaQuery,
  esActividadValidaParaNomina,
  computeTotalNeto,
  getActorId,
  endOfDay,
  buildPagoMethodsSummary,
} = require("./nomina.helpers");

function buildWorkerName(usuario) {
  if (!usuario) return null;
  return `${usuario.nombres || ""} ${usuario.apellidos || ""}`.trim() || `Trabajador #${usuario.id}`;
}

function buildWeekLabel(nomina) {
  if (!nomina) return null;
  return nomina.semana_iso || `${nomina.fecha_inicio}__${nomina.fecha_fin}`;
}

function toDayLabel(dateOnly) {
  const date = new Date(`${dateOnly}T00:00:00.000Z`);
  const labels = ["Dom", "Lun", "Mar", "Mie", "Jue", "Vie", "Sab"];
  return labels[date.getUTCDay()] || null;
}

function uniqueSorted(values = []) {
  return [...new Set(values.filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b)));
}

function buildResumenActividades(actividades = []) {
  const actividadesOrdenadas = [...actividades].sort((a, b) => {
    if (a.fecha_verificada !== b.fecha_verificada) {
      return String(a.fecha_verificada).localeCompare(String(b.fecha_verificada));
    }
    return Number(a.tarea_id) - Number(b.tarea_id);
  });

  const tipos = new Map();
  const fincas = new Map();
  const fechas = [];
  const diasSemana = [];

  for (const actividad of actividadesOrdenadas) {
    const key = actividad.tipo_codigo || "sin_tipo";
    const current = tipos.get(key) || {
      tipo_codigo: actividad.tipo_codigo || null,
      tipo_nombre: actividad.tipo_nombre || "Sin tipo",
      total: 0,
    };
    current.total += 1;
    tipos.set(key, current);

    if (actividad.fecha_verificada) {
      fechas.push(actividad.fecha_verificada);
      diasSemana.push(toDayLabel(actividad.fecha_verificada));
    }
    if (actividad.finca_id) {
      const fincaKey = Number(actividad.finca_id);
      const currentFinca = fincas.get(fincaKey) || {
        finca_id: fincaKey,
        finca_nombre: actividad.finca_nombre || null,
        total_actividades: 0,
        lotes: new Set(),
      };
      currentFinca.total_actividades += 1;
      if (actividad.lote_id) currentFinca.lotes.add(Number(actividad.lote_id));
      fincas.set(fincaKey, currentFinca);
    }
  }

  return {
    fuente: CRITERIO_ACTIVIDAD_VALIDA_NOMINA.fuente,
    total_actividades: actividadesOrdenadas.length,
    dias_laborados: uniqueSorted(fechas).length,
    fechas: uniqueSorted(fechas),
    dias_semana: uniqueSorted(diasSemana),
    finca_ids: uniqueSorted(actividadesOrdenadas.map((actividad) => actividad.finca_id)),
    lote_ids: uniqueSorted(actividadesOrdenadas.map((actividad) => actividad.lote_id)),
    por_finca: [...fincas.values()].map((finca) => ({
      finca_id: finca.finca_id,
      finca_nombre: finca.finca_nombre,
      total_actividades: finca.total_actividades,
      lote_ids: [...finca.lotes].sort((a, b) => a - b),
    })),
    por_tipo: [...tipos.values()].sort((a, b) => b.total - a.total || String(a.tipo_nombre).localeCompare(String(b.tipo_nombre))),
    actividades: actividadesOrdenadas,
  };
}

function filterResumenActividadesByFincas(resumen, scopedFincaIds = []) {
  if (!scopedFincaIds.length) {
    return buildResumenActividades([]);
  }
  const allowed = new Set(scopedFincaIds.map((id) => Number(id)));
  const actividades = Array.isArray(resumen?.actividades)
    ? resumen.actividades.filter((actividad) => actividad.finca_id && allowed.has(Number(actividad.finca_id)))
    : [];
  return buildResumenActividades(actividades);
}

function applyNominaScope(mappedNomina, scopedFincaIds = []) {
  if (!scopedFincaIds.length) {
    return { ...mappedNomina, detalles: [], resumen: { trabajadores: 0, trabajadores_pagados: 0, total_actividades: 0 } };
  }

  const detalles = (mappedNomina.detalles || [])
    .map((detalle) => {
      const resumen = filterResumenActividadesByFincas(detalle.resumen_actividades, scopedFincaIds);
      if (!resumen.total_actividades) return null;
      return {
        ...detalle,
        total_actividades: resumen.total_actividades,
        resumen_actividades: resumen,
      };
    })
    .filter(Boolean);

  return {
    ...mappedNomina,
    detalles,
    resumen: {
      trabajadores: detalles.length,
      trabajadores_pagados: detalles.filter((detalle) => detalle.estado === "PAGADO").length,
      total_actividades: detalles.reduce((acc, detalle) => acc + Number(detalle.total_actividades || 0), 0),
    },
  };
}

async function collectWeeklyActivities({ fecha_inicio, fecha_fin, transaction }) {
  const actividadValida = buildActividadValidaNominaQuery({ fecha_inicio, fecha_fin });
  const tareas = await models.Tarea.findAll({
    where: actividadValida.tareaWhere,
    attributes: ["id", "estado", "fecha_programada", "fecha_fin_real"],
    include: [
      {
        model: models.TareaEstado,
        required: true,
        attributes: ["id", "fecha", "estado"],
        where: {
          estado: actividadValida.tareaEstadoEstado,
          fecha: {
            [Op.between]: [actividadValida.tareaEstadoFechaDesde, actividadValida.tareaEstadoFechaHasta],
          },
        },
      },
      {
        model: models.TareaAsignacion,
        required: true,
        attributes: ["usuario_id", "rol_en_tarea"],
        where: actividadValida.asignacionWhere,
        include: [
          {
            model: models.Usuario,
            required: true,
            attributes: ["id", "cedula", "nombres", "apellidos", "tipo", "estado"],
            where: { estado: "Activo" },
          },
        ],
      },
      { model: models.TipoActividad, required: false, attributes: ["id", "codigo", "nombre"] },
      {
        model: models.Lote,
        required: false,
        attributes: ["id", "nombre", "finca_id"],
        include: [{ model: models.Finca, as: "finca", required: false, attributes: ["id", "nombre"] }],
      },
    ],
    order: [["id", "ASC"]],
    transaction,
  });

  const grouped = new Map();
  const seen = new Set();

  for (const tarea of tareas) {
    const verificadaAt = [...(tarea.TareaEstados || [])]
      .sort((a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime())[0]?.fecha;
    const fechaVerificada = verificadaAt
      ? new Date(verificadaAt).toISOString().slice(0, 10)
      : (tarea.fecha_fin_real ? new Date(tarea.fecha_fin_real).toISOString().slice(0, 10) : null);

    for (const asignacion of tarea.TareaAsignacions || []) {
      const eventoEstado = [...(tarea.TareaEstados || [])]
        .sort((a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime())[0] || null;
      if (!esActividadValidaParaNomina({ tarea, eventoEstado, asignacion })) continue;

      const worker = asignacion.Usuario;
      if (!worker) continue;

      const dedupeKey = `${worker.id}:${tarea.id}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const actividad = {
        tarea_id: Number(tarea.id),
        fecha_verificada: fechaVerificada,
        tipo_codigo: tarea.TipoActividad?.codigo || null,
        tipo_nombre: tarea.TipoActividad?.nombre || null,
        lote_id: tarea.Lote?.id ? Number(tarea.Lote.id) : null,
        lote_nombre: tarea.Lote?.nombre || null,
        finca_id: tarea.Lote?.finca?.id ? Number(tarea.Lote.finca.id) : null,
        finca_nombre: tarea.Lote?.finca?.nombre || null,
      };

      const bucket = grouped.get(Number(worker.id)) || { trabajador: worker, actividades: [] };
      bucket.actividades.push(actividad);
      grouped.set(Number(worker.id), bucket);
    }
  }

  return [...grouped.values()]
    .map((bucket) => ({
      trabajador: bucket.trabajador,
      total_actividades: bucket.actividades.length,
      resumen_actividades: buildResumenActividades(bucket.actividades),
    }))
    .filter((bucket) => bucket.total_actividades > 0)
    .sort((a, b) => buildWorkerName(a.trabajador).localeCompare(buildWorkerName(b.trabajador)));
}

async function sincronizarEstadosNominaPorPagos(nominaId, transaction) {
  const nomina = await models.NominaSemana.findByPk(nominaId, {
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (!nomina) throw notFound("Nomina no encontrada");

  const detalles = await models.NominaDetalle.findAll({
    where: { nomina_id: nomina.id },
    transaction,
    lock: transaction.LOCK.UPDATE,
    order: [["id", "ASC"]],
  });

  let totalNomina = 0;
  let allPaid = true;

  for (const detalle of detalles) {
    const totalNeto = roundMoney(
      detalle.total_neto != null
        ? detalle.total_neto
        : computeTotalNeto({
            monto_definido: detalle.monto_definido,
            bonificaciones: detalle.bonificaciones,
            descuentos: detalle.descuentos,
          })
    );
    const totalPagado = roundMoney(await models.PagoNomina.sum("monto", {
      where: { nomina_detalle_id: detalle.id },
      transaction,
    }) || 0);
    const pendiente = roundMoney(Math.max(totalNeto - totalPagado, 0));

    detalle.total_neto = moneyString(totalNeto);
    detalle.estado = pendiente <= 0.009 ? "PAGADO" : "APROBADO";
    await detalle.save({ transaction });

    totalNomina += totalNeto;
    if (pendiente > 0.009) {
      allPaid = false;
    }
  }

  nomina.total_nomina = moneyString(totalNomina);
  nomina.estado = allPaid ? "PAGADA" : "APROBADA";
  await nomina.save({ transaction });

  return nomina;
}

function mapUsuario(usuario) {
  if (!usuario) return null;
  return {
    id: Number(usuario.id),
    cedula: usuario.cedula || null,
    nombres: usuario.nombres || null,
    apellidos: usuario.apellidos || null,
    nombre: buildWorkerName(usuario),
    tipo: usuario.tipo || null,
  };
}

function mapPago(pago) {
  if (!pago) return null;
  return {
    id: Number(pago.id),
    nomina_detalle_id: Number(pago.nomina_detalle_id),
    monto: moneyString(pago.monto),
    metodo_pago: pago.metodo_pago,
    cuenta_tesoreria_id: Number(pago.cuenta_id),
    cuenta: pago.cuenta
      ? {
          id: Number(pago.cuenta.id),
          nombre: pago.cuenta.nombre,
          tipo: pago.cuenta.tipo,
          saldo_actual: moneyString(pago.cuenta.saldo_actual),
        }
      : null,
    fecha: pago.fecha,
    observaciones: pago.observaciones || null,
    created_at: pago.created_at,
    updated_at: pago.updated_at,
  };
}

function mapNominaDetalle(detalle) {
  const pagos = (detalle.pagos || []).map(mapPago);
  const totalNeto = roundMoney(detalle.total_neto || 0);
  const pagadoTotal = roundMoney((detalle.pagos || []).reduce((acc, pago) => acc + Number(pago.monto || 0), 0));
  const pendiente = roundMoney(Math.max(totalNeto - pagadoTotal, 0));

  return {
    id: Number(detalle.id),
    nomina_id: Number(detalle.nomina_id),
    trabajador_id: Number(detalle.trabajador_id),
    trabajador: mapUsuario(detalle.Trabajador),
    total_actividades: Number(detalle.total_actividades || 0),
    resumen_actividades: detalle.resumen_actividades || {},
    monto_definido: detalle.monto_definido == null ? null : moneyString(detalle.monto_definido),
    bonificaciones: moneyString(detalle.bonificaciones || 0),
    descuentos: moneyString(detalle.descuentos || 0),
    motivo_descuento: detalle.motivo_descuento || null,
    total_neto: moneyString(totalNeto),
    pagado_total: moneyString(pagadoTotal),
    pendiente: moneyString(pendiente),
    estado: detalle.estado,
    pagos,
    metodos_pago_resumen: buildPagoMethodsSummary(detalle.pagos || []),
    created_at: detalle.created_at,
    updated_at: detalle.updated_at,
  };
}

function mapNomina(nomina, { includeDetalles = true } = {}) {
  const detallesMapped = includeDetalles ? (nomina.detalles || []).map(mapNominaDetalle) : [];
  const totalNomina = roundMoney(
    includeDetalles
      ? detallesMapped.reduce((acc, detalle) => acc + Number(detalle.total_neto || 0), 0)
      : Number(nomina.total_nomina || 0)
  );
  const pagadoTotal = roundMoney(
    includeDetalles
      ? detallesMapped.reduce((acc, detalle) => acc + Number(detalle.pagado_total || 0), 0)
      : 0
  );

  return {
    id: Number(nomina.id),
    semana_iso: buildWeekLabel(nomina),
    fecha_inicio: nomina.fecha_inicio,
    fecha_fin: nomina.fecha_fin,
    estado: nomina.estado,
    total_nomina: moneyString(includeDetalles ? totalNomina : nomina.total_nomina || 0),
    pagado_total: moneyString(pagadoTotal),
    saldo_pendiente: moneyString(Math.max(totalNomina - pagadoTotal, 0)),
    observaciones: nomina.observaciones || null,
    created_by: nomina.created_by == null ? null : Number(nomina.created_by),
    approved_by: nomina.approved_by == null ? null : Number(nomina.approved_by),
    anulada_by: nomina.anulada_by == null ? null : Number(nomina.anulada_by),
    motivo_anulacion: nomina.motivo_anulacion || null,
    created_at: nomina.created_at,
    updated_at: nomina.updated_at,
    creador: mapUsuario(nomina.Creador),
    aprobador: mapUsuario(nomina.Aprobador),
    anulador: mapUsuario(nomina.Anulador),
    detalles: detallesMapped,
    resumen: includeDetalles
      ? {
          trabajadores: detallesMapped.length,
          trabajadores_pagados: detallesMapped.filter((detalle) => detalle.estado === "PAGADO").length,
          total_actividades: detallesMapped.reduce((acc, detalle) => acc + Number(detalle.total_actividades || 0), 0),
        }
      : undefined,
  };
}

async function loadNominaById(id, transaction) {
  const nomina = await models.NominaSemana.findByPk(id, {
    include: [
      { model: models.Usuario, as: "Creador", attributes: ["id", "cedula", "nombres", "apellidos", "tipo"] },
      { model: models.Usuario, as: "Aprobador", attributes: ["id", "cedula", "nombres", "apellidos", "tipo"] },
      { model: models.Usuario, as: "Anulador", attributes: ["id", "cedula", "nombres", "apellidos", "tipo"] },
      {
        model: models.NominaDetalle,
        as: "detalles",
        include: [
          { model: models.Usuario, as: "Trabajador", attributes: ["id", "cedula", "nombres", "apellidos", "tipo"] },
          {
            model: models.PagoNomina,
            as: "pagos",
            include: [{ model: models.CuentaTesoreria, as: "cuenta", attributes: ["id", "nombre", "tipo", "saldo_actual"] }],
          },
        ],
      },
    ],
    order: [
      [{ model: models.NominaDetalle, as: "detalles" }, "trabajador_id", "ASC"],
      [{ model: models.NominaDetalle, as: "detalles" }, { model: models.PagoNomina, as: "pagos" }, "id", "ASC"],
    ],
    transaction,
  });

  if (!nomina) throw notFound("Nomina no encontrada");
  return nomina;
}

async function ensureNoDuplicateWeeklyNomina({ fecha_inicio, fecha_fin, transaction }) {
  const existente = await models.NominaSemana.findOne({
    where: {
      fecha_inicio,
      fecha_fin,
      estado: { [Op.ne]: "ANULADA" },
    },
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });

  if (existente) {
    throw conflict("Ya existe una nomina activa para ese rango semanal");
  }
}

function ensureDiscountPolicy({ descuentos, motivo_descuento }) {
  if (roundMoney(descuentos || 0) > 0 && !normalizeText(motivo_descuento)) {
    throw badRequest("motivo_descuento es obligatorio cuando existen descuentos");
  }
}

exports.generarNominaSemanal = async (currentUser, payload = {}) => {
  const actorId = getActorId(currentUser);
  if (!actorId) throw badRequest("created_by es obligatorio");

  const range = parseWeeklyRange(payload);

  const nomina = await sequelize.transaction(async (transaction) => {
    await ensureNoDuplicateWeeklyNomina({ ...range, transaction });

    const consolidado = await collectWeeklyActivities({ ...range, transaction });
    if (!consolidado.length) {
      throw badRequest("No se puede generar una nomina vacia");
    }

    const created = await models.NominaSemana.create(
      {
        semana_iso: range.semana_iso,
        fecha_inicio: range.fecha_inicio,
        fecha_fin: range.fecha_fin,
        estado: "BORRADOR",
        total_nomina: "0.00",
        observaciones: normalizeText(payload.observaciones),
        created_by: actorId,
      },
      { transaction }
    );

    await models.NominaDetalle.bulkCreate(
      consolidado.map((item) => ({
        nomina_id: created.id,
        trabajador_id: item.trabajador.id,
        total_actividades: item.total_actividades,
        resumen_actividades: item.resumen_actividades,
        monto_definido: null,
        bonificaciones: "0.00",
        descuentos: "0.00",
        motivo_descuento: null,
        total_neto: "0.00",
        estado: "PENDIENTE",
      })),
      { transaction }
    );

    return created;
  });

  const respuesta = await exports.obtenerNominaPorId(nomina.id);
  return {
    ...respuesta,
    politica_rango: {
      total_dias: range.total_dias,
      es_semana_calendario_completa: range.es_semana_calendario_completa,
      warnings: range.warnings,
    },
  };
};

exports.obtenerNominaPorId = async (currentUserOrId, maybeId) => {
  const currentUser = currentUserOrId && typeof currentUserOrId === "object" && ("sub" in currentUserOrId || "role" in currentUserOrId)
    ? currentUserOrId
    : null;
  const nominaId = asPositiveInteger(currentUser ? maybeId : currentUserOrId, "nomina_id");
  const nomina = await loadNominaById(nominaId);
  const mapped = mapNomina(nomina);
  if (!currentUser) return mapped;
  return applyNominaScope(mapped, await listScopedFincaIds(currentUser));
};

exports.listarNominas = async (currentUserOrQuery = {}, maybeQuery) => {
  const currentUser = currentUserOrQuery && typeof currentUserOrQuery === "object" && ("sub" in currentUserOrQuery || "role" in currentUserOrQuery)
    ? currentUserOrQuery
    : null;
  const query = currentUser ? (maybeQuery || {}) : (currentUserOrQuery || {});
  const where = {};
  const include = [];
  const search = normalizeText(query.q);
  const trabajadorId = query.trabajador ? asPositiveInteger(query.trabajador, "trabajador") : null;

  if (query.fecha_inicio) {
    where.fecha_inicio = { ...(where.fecha_inicio || {}), [Op.gte]: query.fecha_inicio };
  }
  if (query.fecha_fin) {
    where.fecha_fin = { ...(where.fecha_fin || {}), [Op.lte]: query.fecha_fin };
  }
  if (query.estado) {
    where.estado = String(query.estado).trim().toUpperCase();
  }
  if (search) {
    where[Op.or] = [
      { semana_iso: { [Op.iLike]: `%${search}%` } },
      { observaciones: { [Op.iLike]: `%${search}%` } },
      { "$detalles.Trabajador.nombres$": { [Op.iLike]: `%${search}%` } },
      { "$detalles.Trabajador.apellidos$": { [Op.iLike]: `%${search}%` } },
      { "$detalles.Trabajador.cedula$": { [Op.iLike]: `%${search}%` } },
    ];
  }

  include.push({
    model: models.NominaDetalle,
    as: "detalles",
    required: Boolean(trabajadorId || search),
    attributes: ["id", "trabajador_id", "estado", "total_neto", "resumen_actividades"],
    where: trabajadorId ? { trabajador_id: trabajadorId } : undefined,
    include: [
      {
        model: models.Usuario,
        as: "Trabajador",
        attributes: ["id", "cedula", "nombres", "apellidos", "tipo"],
        required: Boolean(trabajadorId || search),
      },
    ],
  });

  const rows = await models.NominaSemana.findAll({
    where,
    include,
    distinct: true,
    order: [["fecha_inicio", "DESC"], ["id", "DESC"]],
  });

  let filteredRows = rows;
  if (currentUser) {
    const scopedFincaIds = await listScopedFincaIds(currentUser);
    if (!scopedFincaIds.length) return [];
    const allowed = new Set(scopedFincaIds.map((id) => Number(id)));
    filteredRows = rows.filter((nomina) =>
      (nomina.detalles || []).some((detalle) =>
        Array.isArray(detalle.resumen_actividades?.finca_ids)
          ? detalle.resumen_actividades.finca_ids.some((fincaId) => allowed.has(Number(fincaId)))
          : false
      )
    );
  }

  return filteredRows.map((nomina) => ({
    id: Number(nomina.id),
    semana_iso: buildWeekLabel(nomina),
    fecha_inicio: nomina.fecha_inicio,
    fecha_fin: nomina.fecha_fin,
    estado: nomina.estado,
    total_nomina: moneyString(nomina.total_nomina || 0),
    observaciones: nomina.observaciones || null,
    trabajadores: (nomina.detalles || []).length,
    created_at: nomina.created_at,
    updated_at: nomina.updated_at,
  }));
};

exports.definirMontoNominaDetalle = async (_currentUser, payload = {}) => {
  if (Object.prototype.hasOwnProperty.call(payload, "total_actividades")
    || Object.prototype.hasOwnProperty.call(payload, "resumen_actividades")) {
    throw badRequest("La evidencia de actividades no es editable");
  }

  const detalleId = asPositiveInteger(payload.nomina_detalle_id, "nomina_detalle_id");
  const montoDefinido = asNonNegativeMoney(payload.monto_definido, "monto_definido");
  const bonificaciones = asNonNegativeMoney(payload.bonificaciones ?? 0, "bonificaciones");
  const descuentos = asNonNegativeMoney(payload.descuentos ?? 0, "descuentos");
  const motivoDescuento = normalizeText(payload.motivo_descuento);

  ensureDiscountPolicy({ descuentos, motivo_descuento: motivoDescuento });

  const totalNetoCalculado = computeTotalNeto({
    monto_definido: montoDefinido,
    bonificaciones,
    descuentos,
  });

  if (payload.total_neto != null) {
    const totalNetoEnviado = asNonNegativeMoney(payload.total_neto, "total_neto");
    if (Math.abs(totalNetoEnviado - totalNetoCalculado) > 0.009) {
      throw badRequest("total_neto no coincide con monto_definido + bonificaciones - descuentos");
    }
  }

  await sequelize.transaction(async (transaction) => {
    const detalle = await models.NominaDetalle.findByPk(detalleId, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!detalle) throw notFound("Detalle de nomina no encontrado");

    const nomina = await models.NominaSemana.findByPk(detalle.nomina_id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!nomina) throw notFound("Nomina no encontrada");
    if (nomina.estado !== "BORRADOR") {
      throw conflict("Solo se pueden editar detalles de nomina en BORRADOR");
    }

    detalle.monto_definido = moneyString(montoDefinido);
    detalle.bonificaciones = moneyString(bonificaciones);
    detalle.descuentos = moneyString(descuentos);
    detalle.motivo_descuento = motivoDescuento;
    detalle.total_neto = moneyString(totalNetoCalculado);
    await detalle.save({ transaction });
  });

  const nomina = await loadNominaById(
    (
      await models.NominaDetalle.findByPk(detalleId, { attributes: ["nomina_id"] })
    ).nomina_id
  );
  const detalle = (nomina.detalles || []).find((item) => Number(item.id) === detalleId);
  return mapNominaDetalle(detalle);
};

exports.aprobarNomina = async (currentUser, nominaIdRaw) => {
  const nominaId = asPositiveInteger(nominaIdRaw, "nomina_id");
  const actorId = getActorId(currentUser);
  if (!actorId) throw badRequest("approved_by es obligatorio");

  await sequelize.transaction(async (transaction) => {
    const nomina = await models.NominaSemana.findByPk(nominaId, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!nomina) throw notFound("Nomina no encontrada");
    if (nomina.estado === "APROBADA" || nomina.estado === "PAGADA") {
      throw conflict("La nomina ya fue aprobada");
    }
    if (nomina.estado === "ANULADA") {
      throw conflict("No se puede aprobar una nomina anulada");
    }

    const detalles = await models.NominaDetalle.findAll({
      where: { nomina_id: nomina.id },
      transaction,
      lock: transaction.LOCK.UPDATE,
      order: [["id", "ASC"]],
    });
    if (!detalles.length) {
      throw badRequest("No se puede aprobar una nomina sin detalles");
    }

    for (const detalle of detalles) {
      if (detalle.monto_definido == null) {
        throw badRequest(`Falta monto_definido en el detalle ${detalle.id}`);
      }
      ensureDiscountPolicy({
        descuentos: detalle.descuentos,
        motivo_descuento: detalle.motivo_descuento,
      });

      const totalNeto = computeTotalNeto({
        monto_definido: detalle.monto_definido,
        bonificaciones: detalle.bonificaciones,
        descuentos: detalle.descuentos,
      });

      detalle.total_neto = moneyString(totalNeto);
      detalle.estado = "APROBADO";
      await detalle.save({ transaction });
    }

    const totalNomina = roundMoney(detalles.reduce((acc, detalle) => acc + Number(detalle.total_neto || 0), 0));
    nomina.total_nomina = moneyString(totalNomina);
    nomina.estado = "APROBADA";
    nomina.approved_by = actorId;
    await nomina.save({ transaction });
  });

  return exports.obtenerNominaPorId(nominaId);
};

exports.registrarPagoNomina = async (currentUser, payload = {}) => {
  const detalleId = asPositiveInteger(payload.nomina_detalle_id, "nomina_detalle_id");
  const result = await sequelize.transaction(async (transaction) => {
    const detalle = await models.NominaDetalle.findByPk(detalleId, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!detalle) throw notFound("Detalle de nomina no encontrado");

    const nomina = await models.NominaSemana.findByPk(detalle.nomina_id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!nomina) throw notFound("Nomina no encontrada");
    if (!["APROBADA", "PAGADA"].includes(nomina.estado)) {
      throw conflict("Solo se puede pagar una nomina aprobada");
    }

    const pago = await tesoreriaService.registrarPagoNominaOperacion(detalle.id, payload, { transaction });
    await sincronizarEstadosNominaPorPagos(nomina.id, transaction);

    return {
      pago,
      nomina_id: nomina.id,
    };
  });

  const nomina = await exports.obtenerNominaPorId(result.nomina_id);
  const detalle = nomina.detalles.find((item) => item.id === detalleId) || null;

  return {
    pago: result.pago,
    detalle,
    nomina,
  };
};

exports.anularNomina = async (currentUser, nominaIdRaw, payload = {}) => {
  const nominaId = asPositiveInteger(nominaIdRaw, "nomina_id");
  const actorId = getActorId(currentUser);
  if (!actorId) throw badRequest("anulada_by es obligatorio");
  const motivo = normalizeText(payload.motivo_anulacion);
  if (!motivo) throw badRequest("motivo_anulacion es obligatorio");

  await sequelize.transaction(async (transaction) => {
    const nomina = await models.NominaSemana.findByPk(nominaId, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!nomina) throw notFound("Nomina no encontrada");
    if (nomina.estado === "ANULADA") {
      throw conflict("La nomina ya fue anulada");
    }
    if (nomina.estado === "PAGADA") {
      throw conflict("No se puede anular una nomina pagada sin reversa financiera formal");
    }

    const pagosRegistrados = await models.PagoNomina.count({
      include: [
        {
          model: models.NominaDetalle,
          as: "nominaDetalle",
          required: true,
          where: { nomina_id: nomina.id },
          attributes: [],
        },
      ],
      transaction,
    });

    if (pagosRegistrados > 0) {
      throw conflict("No se puede anular una nomina con pagos registrados");
    }
    if (!["BORRADOR", "APROBADA"].includes(nomina.estado)) {
      throw conflict("La nomina no admite anulación en su estado actual");
    }

    nomina.estado = "ANULADA";
    nomina.anulada_by = actorId;
    nomina.motivo_anulacion = motivo;
    await nomina.save({ transaction });
  });

  return exports.obtenerNominaPorId(nominaId);
};

exports.obtenerDetalleActividades = async (currentUserOrNominaId, detalleIdOrNominaId, maybeDetalleId) => {
  const currentUser = currentUserOrNominaId && typeof currentUserOrNominaId === "object" && ("sub" in currentUserOrNominaId || "role" in currentUserOrNominaId)
    ? currentUserOrNominaId
    : null;
  const nominaId = asPositiveInteger(currentUser ? detalleIdOrNominaId : currentUserOrNominaId, "nomina_id");
  const detalleId = asPositiveInteger(currentUser ? maybeDetalleId : detalleIdOrNominaId, "detalle_id");

  const detalle = await models.NominaDetalle.findOne({
    where: { id: detalleId, nomina_id: nominaId },
    include: [{ model: models.Usuario, as: "Trabajador", attributes: ["id", "cedula", "nombres", "apellidos", "tipo"] }],
  });
  if (!detalle) throw notFound("Detalle de nomina no encontrado");

  const data = {
    detalle_id: Number(detalle.id),
    nomina_id: Number(detalle.nomina_id),
    trabajador: mapUsuario(detalle.Trabajador),
    total_actividades: Number(detalle.total_actividades || 0),
    resumen_actividades: detalle.resumen_actividades || {},
  };
  if (!currentUser) return data;

  const resumen = filterResumenActividadesByFincas(data.resumen_actividades, await listScopedFincaIds(currentUser));
  return {
    ...data,
    total_actividades: resumen.total_actividades,
    resumen_actividades: resumen,
  };
};

exports.listarNominasBorrador = async () => {
  const rows = await models.NominaSemana.findAll({
    where: { estado: "BORRADOR" },
    order: [["fecha_inicio", "DESC"]],
  });

  return rows.map((row) => ({
    id: Number(row.id),
    semana_iso: buildWeekLabel(row),
    fecha_inicio: row.fecha_inicio,
    fecha_fin: row.fecha_fin,
    estado: row.estado,
    total_nomina: moneyString(row.total_nomina || 0),
    created_at: row.created_at,
    updated_at: row.updated_at,
  }));
};

exports.misRecibos = async (currentUser) => {
  const trabajadorId = getActorId(currentUser);
  if (!trabajadorId) return [];

  const detalles = await models.NominaDetalle.findAll({
    where: { trabajador_id: trabajadorId },
    include: [
      {
        model: models.NominaSemana,
        as: "nomina",
        attributes: ["id", "semana_iso", "fecha_inicio", "fecha_fin", "estado"],
      },
      {
        model: models.PagoNomina,
        as: "pagos",
        include: [{ model: models.CuentaTesoreria, as: "cuenta", attributes: ["id", "nombre", "tipo"] }],
      },
    ],
    order: [[{ model: models.NominaSemana, as: "nomina" }, "fecha_inicio", "DESC"]],
  });

  return detalles.map((detalle) => ({
    detalle_id: Number(detalle.id),
    nomina_id: Number(detalle.nomina_id),
    semana_iso: detalle.nomina?.semana_iso || null,
    fecha_inicio: detalle.nomina?.fecha_inicio || null,
    fecha_fin: detalle.nomina?.fecha_fin || null,
    estado_nomina: detalle.nomina?.estado || null,
    total_neto: moneyString(detalle.total_neto || 0),
    pagado_total: moneyString((detalle.pagos || []).reduce((acc, pago) => acc + Number(pago.monto || 0), 0)),
    pagos: (detalle.pagos || []).map(mapPago),
  }));
};

exports.sincronizarEstadosNominaPorPagos = sincronizarEstadosNominaPorPagos;
