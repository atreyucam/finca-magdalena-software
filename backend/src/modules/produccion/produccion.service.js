const { Op } = require("sequelize");
const { models, sequelize } = require("../../db");
const {
  assertCurrentUserCanOperateLote,
  assertFincaScope,
  listScopedFincaIds,
} = require("../fincas/fincaScope.service");

const CLASIFICACIONES = Object.freeze({
  EXPORTACION: "EXPORTACION",
  NACIONAL: "NACIONAL",
  RECHAZO: "RECHAZO",
});

const ESTADOS_PRODUCCION = Object.freeze({
  ACTIVA: "ACTIVA",
  AJUSTADA: "AJUSTADA",
});

const TIPOS_MOVIMIENTO = Object.freeze({
  RECLASIFICACION: "RECLASIFICACION",
  DEVOLUCION: "DEVOLUCION",
  AJUSTE: "AJUSTE",
});

const REFERENCIAS = Object.freeze({
  VENTA: "VENTA",
  MANUAL: "MANUAL",
  SISTEMA: "SISTEMA",
});

const DEVOLUCIONES_COMERCIALES_PERMITIDAS = Object.freeze({
  [CLASIFICACIONES.EXPORTACION]: [CLASIFICACIONES.NACIONAL],
  [CLASIFICACIONES.NACIONAL]: [CLASIFICACIONES.RECHAZO],
  [CLASIFICACIONES.RECHAZO]: [],
});

const ESTADOS_VENTA_CONSUMEN_STOCK = Object.freeze([
  "ENTREGADA",
  "LIQUIDADA",
  "CON_AJUSTES",
  "FACTURADA",
  "CERRADA",
]);

function badRequest(message = "Solicitud invalida") {
  const error = new Error(message);
  error.status = 400;
  error.code = "BAD_REQUEST";
  return error;
}

function notFound(message = "No encontrado") {
  const error = new Error(message);
  error.status = 404;
  error.code = "NOT_FOUND";
  return error;
}

function conflict(message = "Conflicto de datos") {
  const error = new Error(message);
  error.status = 409;
  error.code = "CONFLICT";
  return error;
}

function roundQty(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 1000) / 1000;
}

function qtyString(value) {
  return roundQty(value).toFixed(3);
}

function ventaQty(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

function ventaQtyString(value) {
  return ventaQty(value).toFixed(2);
}

function asPositiveInteger(value, fieldName) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) {
    throw badRequest(`${fieldName} debe ser un entero positivo`);
  }
  return n;
}

function asPositiveNumber(value, fieldName) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) {
    throw badRequest(`${fieldName} debe ser mayor a 0`);
  }
  return roundQty(n);
}

function asTrimmedText(value, fieldName, { required = false, fallback = null } = {}) {
  const text = String(value ?? "").trim();
  if (!text) {
    if (required) throw badRequest(`${fieldName} es obligatorio`);
    return fallback;
  }
  return text;
}

function normalizeClasificacion(value, fieldName = "clasificacion") {
  const normalized = asTrimmedText(value, fieldName, { required: true }).toUpperCase();
  if (!Object.values(CLASIFICACIONES).includes(normalized)) {
    throw badRequest(`${fieldName} invalida`);
  }
  return normalized;
}

function normalizeUnidad(value) {
  const unidad = asTrimmedText(value, "unidad", { fallback: "GAVETA" }).toUpperCase();
  if (!unidad) throw badRequest("unidad es obligatoria");
  return unidad;
}

function getActorId(actor) {
  if (actor == null) return null;
  if (typeof actor === "object") return actor.sub ?? actor.id ?? actor.usuario_id ?? null;
  return actor;
}

async function withTransaction(options, work) {
  const transaction = options?.transaction || options?.t;
  if (transaction) return work(transaction);
  return sequelize.transaction(work);
}

function normalizeTaskClassification(raw = {}) {
  const source =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? raw
      : {};

  const exportacion = Math.max(0, Number(source.exportacion || 0));
  const nacional = Math.max(0, Number(source.nacional || 0));
  const rechazo = Math.max(0, Number(source.rechazo || 0));

  return {
    [CLASIFICACIONES.EXPORTACION]: roundQty(exportacion),
    [CLASIFICACIONES.NACIONAL]: roundQty(nacional),
    [CLASIFICACIONES.RECHAZO]: roundQty(rechazo),
    total: roundQty(exportacion + nacional + rechazo),
  };
}

function extractClassificationFromTaskRow(raw = {}) {
  if (Array.isArray(raw?.clasificacion)) {
    const grouped = { exportacion: 0, nacional: 0, rechazo: 0 };
    for (const row of raw.clasificacion) {
      const destino = String(row?.destino || "").trim().toLowerCase();
      const cantidad = Math.max(0, Number(row?.gavetas ?? row?.gabetas ?? row?.cantidad ?? 0));
      if (destino.includes("export")) grouped.exportacion += cantidad;
      else if (destino.includes("nacional")) grouped.nacional += cantidad;
      else if (destino.includes("rechazo")) grouped.rechazo += cantidad;
    }
    return normalizeTaskClassification(grouped);
  }

  if (raw?.clasificacion && typeof raw.clasificacion === "object") {
    return normalizeTaskClassification(raw.clasificacion);
  }

  return normalizeTaskClassification(raw);
}

function mapMovement(movimiento) {
  if (!movimiento) return null;
  return {
    id: Number(movimiento.id),
    produccion_detalle_origen_id: Number(movimiento.produccion_detalle_origen_id),
    lote_id: Number(movimiento.lote_id),
    clasificacion_origen: movimiento.clasificacion_origen,
    clasificacion_destino: movimiento.clasificacion_destino,
    cantidad: qtyString(movimiento.cantidad),
    tipo_movimiento: movimiento.tipo_movimiento,
    referencia_tipo: movimiento.referencia_tipo,
    referencia_id: movimiento.referencia_id == null ? null : Number(movimiento.referencia_id),
    usuario_id: movimiento.usuario_id == null ? null : Number(movimiento.usuario_id),
    fecha: movimiento.fecha,
    observacion: movimiento.observacion || null,
  };
}

function mapDetalle(detalle) {
  if (!detalle) return null;
  return {
    id: Number(detalle.id),
    produccion_id: Number(detalle.produccion_id),
    clasificacion: detalle.clasificacion,
    cantidad: qtyString(detalle.cantidad),
    unidad: detalle.unidad,
    created_at: detalle.created_at,
    movimientos: Array.isArray(detalle.movimientos)
      ? detalle.movimientos.map(mapMovement)
      : [],
  };
}

function buildProduccionSummary(detalles = []) {
  const summary = {
    [CLASIFICACIONES.EXPORTACION]: 0,
    [CLASIFICACIONES.NACIONAL]: 0,
    [CLASIFICACIONES.RECHAZO]: 0,
  };

  for (const detalle of detalles) {
    summary[detalle.clasificacion] = roundQty(summary[detalle.clasificacion] + Number(detalle.cantidad || 0));
  }

  return {
    exportacion: qtyString(summary[CLASIFICACIONES.EXPORTACION]),
    nacional: qtyString(summary[CLASIFICACIONES.NACIONAL]),
    rechazo: qtyString(summary[CLASIFICACIONES.RECHAZO]),
    total: qtyString(
      summary[CLASIFICACIONES.EXPORTACION] +
      summary[CLASIFICACIONES.NACIONAL] +
      summary[CLASIFICACIONES.RECHAZO]
    ),
  };
}

function mapProduccion(produccion) {
  if (!produccion) return null;

  const detalles = Array.isArray(produccion.detalles)
    ? produccion.detalles.map(mapDetalle)
    : [];

  return {
    id: Number(produccion.id),
    tarea_id: Number(produccion.tarea_id),
    lote_id: Number(produccion.lote_id),
    fecha: produccion.fecha,
    estado: produccion.estado,
    created_at: produccion.created_at,
    detalles,
    resumen: buildProduccionSummary(detalles),
  };
}

async function loadProduccionesByTask(tareaId, transaction) {
  const producciones = await models.Produccion.findAll({
    where: { tarea_id: tareaId },
    include: [
      {
        model: models.ProduccionDetalle,
        as: "detalles",
        include: [
          {
            model: models.ProduccionMovimiento,
            as: "movimientos",
            required: false,
          },
        ],
      },
    ],
    order: [
      ["id", "ASC"],
      [{ model: models.ProduccionDetalle, as: "detalles" }, "id", "ASC"],
      [{ model: models.ProduccionDetalle, as: "detalles" }, { model: models.ProduccionMovimiento, as: "movimientos" }, "id", "ASC"],
    ],
    transaction,
  });

  return producciones.map(mapProduccion);
}

async function resolveTaskForProduction(tareaId, transaction) {
  const tarea = await models.Tarea.findByPk(tareaId, {
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });

  if (!tarea) throw notFound("Tarea no encontrada");

  const [tipoActividad, lote, cosecha] = await Promise.all([
    models.TipoActividad.findByPk(tarea.tipo_id, {
      attributes: ["codigo", "nombre"],
      transaction,
    }),
    models.Lote.findByPk(tarea.lote_id, {
      attributes: ["id", "finca_id", "nombre"],
      transaction,
    }),
    models.Cosecha.findByPk(tarea.cosecha_id, {
      attributes: ["id", "finca_id"],
      transaction,
    }),
  ]);

  tarea.TipoActividad = tipoActividad;
  tarea.Lote = lote;
  tarea.Cosecha = cosecha;

  const tipoCodigo = String(tarea.TipoActividad?.codigo || "").trim().toLowerCase();
  if (tipoCodigo !== "cosecha") {
    throw badRequest("Solo las tareas de tipo COSECHA pueden generar produccion");
  }

  if (String(tarea.estado || "") !== "Verificada") {
    throw badRequest("La produccion solo puede nacer desde una tarea verificada");
  }

  return tarea;
}

function buildPersistedDetallesPayload({ produccionId, unidad, clasificacion }) {
  return Object.values(CLASIFICACIONES)
    .map((classification) => ({
      produccion_id: produccionId,
      clasificacion: classification,
      cantidad: roundQty(clasificacion[classification] || 0),
      unidad,
    }))
    .filter((row) => row.cantidad > 0)
    .map((row) => ({
      ...row,
      cantidad: qtyString(row.cantidad),
    }));
}

function buildTaskProductionRows(tarea) {
  const detalle = tarea?.detalles || {};
  const unidadGlobal = normalizeUnidad(detalle.unidad || detalle.unidad_produccion || "GAVETA");
  const rowsRaw = Array.isArray(detalle.produccion_lotes) ? detalle.produccion_lotes : [];
  const grouped = new Map();

  const addRow = (loteId, clasificacion, unidad) => {
    const key = `${loteId}:${unidad}`;
    const current = grouped.get(key) || {
      lote_id: loteId,
      unidad,
      clasificacion: {
        [CLASIFICACIONES.EXPORTACION]: 0,
        [CLASIFICACIONES.NACIONAL]: 0,
        [CLASIFICACIONES.RECHAZO]: 0,
      },
    };

    current.clasificacion[CLASIFICACIONES.EXPORTACION] = roundQty(
      current.clasificacion[CLASIFICACIONES.EXPORTACION] + Number(clasificacion[CLASIFICACIONES.EXPORTACION] || 0)
    );
    current.clasificacion[CLASIFICACIONES.NACIONAL] = roundQty(
      current.clasificacion[CLASIFICACIONES.NACIONAL] + Number(clasificacion[CLASIFICACIONES.NACIONAL] || 0)
    );
    current.clasificacion[CLASIFICACIONES.RECHAZO] = roundQty(
      current.clasificacion[CLASIFICACIONES.RECHAZO] + Number(clasificacion[CLASIFICACIONES.RECHAZO] || 0)
    );

    grouped.set(key, current);
  };

  if (rowsRaw.length > 0) {
    for (const row of rowsRaw) {
      const loteId = asPositiveInteger(row?.lote_id, "lote_id en produccion_lotes");
      const unidad = normalizeUnidad(row?.unidad || unidadGlobal);
      const clasificacion = extractClassificationFromTaskRow(row);
      if (clasificacion.total <= 0) {
        throw badRequest(`La produccion del lote ${loteId} debe ser mayor a 0`);
      }
      addRow(loteId, clasificacion, unidad);
    }
  } else {
    const clasificacion = extractClassificationFromTaskRow(detalle);
    if (clasificacion.total <= 0) {
      throw badRequest("La tarea de cosecha no tiene produccion clasificada valida");
    }
    addRow(Number(tarea.lote_id), clasificacion, unidadGlobal);
  }

  return [...grouped.values()].map((row) => ({
    lote_id: row.lote_id,
    unidad: row.unidad,
    clasificacion: row.clasificacion,
    total: roundQty(
      row.clasificacion[CLASIFICACIONES.EXPORTACION] +
      row.clasificacion[CLASIFICACIONES.NACIONAL] +
      row.clasificacion[CLASIFICACIONES.RECHAZO]
    ),
  }));
}

async function validateProductionLotsForTask(tarea, rows, transaction) {
  const loteIds = [...new Set(rows.map((row) => Number(row.lote_id)))];
  const lotes = await models.Lote.findAll({
    where: { id: { [Op.in]: loteIds } },
    attributes: ["id", "finca_id", "estado"],
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });

  if (lotes.length !== loteIds.length) {
    throw badRequest("Uno o mas lotes de produccion no existen");
  }

  const fincaEsperada = Number(tarea.Lote?.finca_id || tarea.Cosecha?.finca_id || 0);
  for (const lote of lotes) {
    if (lote.estado !== "Activo") {
      throw badRequest("No se puede generar producción sobre lotes inactivos");
    }
    if (fincaEsperada > 0 && Number(lote.finca_id) !== fincaEsperada) {
      throw badRequest("Todos los lotes de produccion deben pertenecer a la misma finca de la tarea");
    }
  }
}

async function markProduccionAsAdjusted(produccionId, transaction) {
  await models.Produccion.update(
    { estado: ESTADOS_PRODUCCION.AJUSTADA },
    { where: { id: produccionId }, transaction }
  );
}

async function resolveDetalleOrigen(detailId, transaction) {
  const detalle = await models.ProduccionDetalle.findByPk(detailId, {
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });

  if (!detalle) throw notFound("Detalle de produccion no encontrado");
  detalle.produccion = await models.Produccion.findByPk(detalle.produccion_id, {
    attributes: ["id", "lote_id", "estado"],
    transaction,
  });
  return detalle;
}

async function getMovimientosForDetalle(detailId, transaction) {
  return models.ProduccionMovimiento.findAll({
    where: { produccion_detalle_origen_id: detailId },
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });
}

function computeRootAvailability({ detalle, movimientos, clasificacionOrigen }) {
  const base =
    detalle.clasificacion === clasificacionOrigen
      ? Number(detalle.cantidad || 0)
      : 0;

  let entradas = 0;
  let salidas = 0;

  for (const movimiento of movimientos) {
    if (movimiento.clasificacion_destino === clasificacionOrigen) {
      entradas += Number(movimiento.cantidad || 0);
    }
    if (movimiento.clasificacion_origen === clasificacionOrigen) {
      salidas += Number(movimiento.cantidad || 0);
    }
  }

  return roundQty(base + entradas - salidas);
}

function addToMap(map, loteId, clasificacion, field, amount) {
  const key = `${loteId}:${clasificacion}`;
  const current = map.get(key) || {
    lote_id: Number(loteId),
    clasificacion,
    producido_inicial: 0,
    movimientos_entrada: 0,
    movimientos_salida: 0,
    stock_actual: 0,
    comprometido_ventas: 0,
    disponible_ventas: 0,
  };

  current[field] = roundQty(current[field] + Number(amount || 0));
  map.set(key, current);
}

async function loadCommercialDeliveries(filters = {}, transaction) {
  const where = {};
  if (filters?.detalleId) {
    where.produccion_detalle_origen_id = asPositiveInteger(filters.detalleId, "produccion_detalle_origen_id");
  }
  if (filters?.lote_id) {
    where.lote_id = asPositiveInteger(filters.lote_id, "lote_id");
  }

  return models.EntregaDetalle.findAll({
    where: Object.keys(where).length ? where : undefined,
    include: [
      {
        model: models.EntregaVenta,
        as: "entrega",
        required: true,
        include: [
          {
            model: models.Venta,
            as: "venta",
            required: true,
            attributes: ["id", "estado", "tipo_venta"],
            where: { estado: { [Op.in]: ESTADOS_VENTA_CONSUMEN_STOCK } },
          },
        ],
      },
    ],
    transaction,
  });
}

async function loadCommercialReturns(filters = {}, transaction) {
  const where = {};
  if (filters?.detalleId) {
    where.produccion_detalle_origen_id = asPositiveInteger(filters.detalleId, "produccion_detalle_origen_id");
  }
  if (filters?.clasificacion) {
    where.clasificacion_origen = normalizeClasificacion(filters.clasificacion, "clasificacion_origen");
  }

  return models.DevolucionDetalle.findAll({
    where: Object.keys(where).length ? where : undefined,
    include: [
      {
        model: models.DevolucionVenta,
        as: "devolucion",
        required: true,
        include: [
          {
            model: models.Venta,
            as: "venta",
            required: true,
            attributes: ["id", "estado", "tipo_venta"],
            where: { estado: { [Op.in]: ESTADOS_VENTA_CONSUMEN_STOCK } },
          },
        ],
      },
      {
        model: models.ProduccionDetalle,
        as: "detalleOrigen",
        required: true,
        include: [
          {
            model: models.Produccion,
            as: "produccion",
            attributes: ["id", "lote_id"],
          },
        ],
      },
    ],
    transaction,
  });
}

async function resolveCommercialCommitmentByDetalle({ detalleId, clasificacion, transaction }) {
  const normalizedClass = normalizeClasificacion(clasificacion, "clasificacion");
  const [deliveries, returns] = await Promise.all([
    loadCommercialDeliveries({ detalleId }, transaction),
    loadCommercialReturns({ detalleId, clasificacion: normalizedClass }, transaction),
  ]);

  let deliveredQty = 0;
  for (const delivery of deliveries) {
    if (delivery.entrega?.venta?.tipo_venta === normalizedClass) {
      deliveredQty += Number(delivery.cantidad_gavetas || 0);
    }
  }

  const returnedQty = returns.reduce((acc, row) => acc + Number(row.cantidad_gavetas || 0), 0);
  return roundQty(Math.max(0, deliveredQty - returnedQty));
}

async function buildProductionLedger(filters = {}, transaction) {
  const loteIdFilter = filters?.lote_id ? asPositiveInteger(filters.lote_id, "lote_id") : null;

  const detalles = await models.ProduccionDetalle.findAll({
    include: [
      {
        model: models.Produccion,
        as: "produccion",
        attributes: ["id", "lote_id", "tarea_id", "estado"],
        ...(loteIdFilter
          ? {
              where: { lote_id: loteIdFilter },
              required: true,
            }
          : {}),
      },
    ],
    transaction,
  });

  const movimientos = await models.ProduccionMovimiento.findAll({
    include: [
      {
        model: models.ProduccionDetalle,
        as: "detalleOrigen",
        attributes: ["id", "clasificacion", "cantidad"],
        include: [
          {
            model: models.Produccion,
            as: "produccion",
            attributes: ["id", "lote_id"],
          },
        ],
      },
    ],
    transaction,
  });
  const [deliveries, returns] = await Promise.all([
    loadCommercialDeliveries(loteIdFilter ? { lote_id: loteIdFilter } : {}, transaction),
    loadCommercialReturns({}, transaction),
  ]);

  const ledger = new Map();

  for (const detalle of detalles) {
    const loteId = Number(detalle.produccion.lote_id);
    addToMap(ledger, loteId, detalle.clasificacion, "producido_inicial", Number(detalle.cantidad || 0));
    addToMap(ledger, loteId, detalle.clasificacion, "stock_actual", Number(detalle.cantidad || 0));
  }

  for (const movimiento of movimientos) {
    const loteOrigen = Number(movimiento.detalleOrigen?.produccion?.lote_id || 0);
    const loteDestino = Number(movimiento.lote_id);

    if (!loteOrigen || !loteDestino) continue;
    if (loteIdFilter && loteOrigen !== loteIdFilter && loteDestino !== loteIdFilter) continue;

    addToMap(ledger, loteOrigen, movimiento.clasificacion_origen, "movimientos_salida", Number(movimiento.cantidad || 0));
    addToMap(ledger, loteOrigen, movimiento.clasificacion_origen, "stock_actual", -Number(movimiento.cantidad || 0));
    addToMap(ledger, loteDestino, movimiento.clasificacion_destino, "movimientos_entrada", Number(movimiento.cantidad || 0));
    addToMap(ledger, loteDestino, movimiento.clasificacion_destino, "stock_actual", Number(movimiento.cantidad || 0));
  }

  for (const origen of deliveries) {
    addToMap(
      ledger,
      Number(origen.lote_id),
      origen.entrega?.venta?.tipo_venta,
      "comprometido_ventas",
      Number(origen.cantidad_gavetas || 0)
    );
  }

  for (const devolucion of returns) {
    const loteOrigen = Number(devolucion.detalleOrigen?.produccion?.lote_id || 0);
    if (!loteOrigen) continue;
    if (loteIdFilter && loteOrigen !== loteIdFilter) continue;

    addToMap(
      ledger,
      loteOrigen,
      devolucion.clasificacion_origen,
      "comprometido_ventas",
      -Number(devolucion.cantidad_gavetas || 0)
    );
  }

  const rows = [...ledger.values()]
    .map((row) => {
      const disponibleVentas =
        row.clasificacion === CLASIFICACIONES.RECHAZO
          ? row.stock_actual
          : roundQty(row.stock_actual - row.comprometido_ventas);

      return {
        lote_id: row.lote_id,
        clasificacion: row.clasificacion,
        producido_inicial: qtyString(row.producido_inicial),
        movimientos_entrada: qtyString(row.movimientos_entrada),
        movimientos_salida: qtyString(row.movimientos_salida),
        stock_actual: qtyString(Math.max(0, row.stock_actual)),
        comprometido_ventas: qtyString(row.comprometido_ventas),
        disponible_ventas: qtyString(Math.max(0, disponibleVentas)),
      };
    })
    .filter((row) => !filters?.clasificacion || row.clasificacion === normalizeClasificacion(filters.clasificacion))
    .sort((a, b) => (a.lote_id - b.lote_id) || a.clasificacion.localeCompare(b.clasificacion));

  const resumenPorLote = {};
  for (const row of rows) {
    const loteKey = String(row.lote_id);
    resumenPorLote[loteKey] ||= {
      lote_id: row.lote_id,
      exportacion: {
        producido_inicial: "0.000",
        stock_actual: "0.000",
        comprometido_ventas: "0.000",
        disponible_ventas: "0.000",
      },
      nacional: {
        producido_inicial: "0.000",
        stock_actual: "0.000",
        comprometido_ventas: "0.000",
        disponible_ventas: "0.000",
      },
      rechazo: {
        producido_inicial: "0.000",
        stock_actual: "0.000",
        comprometido_ventas: "0.000",
        disponible_ventas: "0.000",
      },
    };

    const bucket = row.clasificacion.toLowerCase();
    resumenPorLote[loteKey][bucket] = {
      producido_inicial: row.producido_inicial,
      stock_actual: row.stock_actual,
      comprometido_ventas: row.comprometido_ventas,
      disponible_ventas: row.disponible_ventas,
    };
  }

  return { rows, resumenPorLote, movimientos };
}

function normalizeAllowedDestinations(sourceClassification) {
  return DEVOLUCIONES_COMERCIALES_PERMITIDAS[sourceClassification] || [];
}

async function resolveLote(loteId, transaction) {
  const lote = await models.Lote.findByPk(loteId, {
    attributes: ["id", "finca_id", "estado"],
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });

  if (!lote) throw notFound("Lote no encontrado");
  if (lote.estado !== "Activo") throw conflict("El lote está inactivo y no admite operaciones de producción");
  return lote;
}

async function resolveSaleDeliveryLine({ ventaId, detalleId, entregaDetalleId, transaction }) {
  const where = {};
  if (entregaDetalleId) {
    where.id = asPositiveInteger(entregaDetalleId, "entrega_detalle_id");
  }
  if (detalleId) {
    where.produccion_detalle_origen_id = asPositiveInteger(
      detalleId,
      "produccion_detalle_origen_id"
    );
  }

  return models.EntregaDetalle.findOne({
    where,
    include: [
      {
        model: models.EntregaVenta,
        as: "entrega",
        required: true,
        where: { venta_id: ventaId },
        include: [
          {
            model: models.Venta,
            as: "venta",
            required: true,
            attributes: ["id", "estado", "tipo_venta"],
          },
        ],
      },
    ],
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });
}

async function resolveReturnedBySaleDeliveryLine({ ventaId, entregaDetalleId, transaction }) {
  const rows = await models.DevolucionDetalle.findAll({
    where: { entrega_detalle_id: asPositiveInteger(entregaDetalleId, "entrega_detalle_id") },
    include: [
      {
        model: models.DevolucionVenta,
        as: "devolucion",
        required: true,
        where: { venta_id: ventaId },
      },
    ],
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });

  return rows.reduce((acc, row) => acc + Number(row.cantidad_gavetas || 0), 0);
}

exports.crearProduccionDesdeTarea = async (tareaId, options = {}) => {
  const taskId = asPositiveInteger(tareaId, "tarea_id");

  return withTransaction(options, async (transaction) => {
    const tarea = await resolveTaskForProduction(taskId, transaction);

    const existentes = await loadProduccionesByTask(taskId, transaction);
    if (existentes.length > 0) {
      return {
        tarea_id: taskId,
        producciones: existentes,
        creada: false,
      };
    }

    const rows = buildTaskProductionRows(tarea);
    await validateProductionLotsForTask(tarea, rows, transaction);

    for (const row of rows) {
      const produccion = await models.Produccion.create(
        {
          tarea_id: taskId,
          lote_id: row.lote_id,
          fecha: tarea.fecha_fin_real || new Date(),
          estado: ESTADOS_PRODUCCION.ACTIVA,
        },
        { transaction }
      );

      const detallesPayload = buildPersistedDetallesPayload({
        produccionId: produccion.id,
        unidad: row.unidad,
        clasificacion: row.clasificacion,
      });

      if (!detallesPayload.length) {
        throw badRequest(`El lote ${row.lote_id} no tiene detalles de produccion positivos`);
      }

      await models.ProduccionDetalle.bulkCreate(detallesPayload, { transaction });
    }

    return {
      tarea_id: taskId,
      producciones: await loadProduccionesByTask(taskId, transaction),
      creada: true,
    };
  });
};

exports.listarProduccionPorTarea = async (tareaId, options = {}) => {
  const taskId = asPositiveInteger(tareaId, "tarea_id");
  const transaction = options?.transaction || options?.t;
  if (options.currentUser) {
    const tarea = await models.Tarea.findByPk(taskId, {
      attributes: ["id", "lote_id"],
      transaction,
    });
    if (!tarea) throw notFound("Tarea no encontrada");
    const lote = await models.Lote.findByPk(tarea.lote_id, {
      attributes: ["id", "finca_id"],
      transaction,
    });
    if (!lote) throw notFound("Lote no encontrado");
    await assertFincaScope(options.currentUser, lote.finca_id);
  }

  return {
    tarea_id: taskId,
    producciones: await loadProduccionesByTask(taskId, transaction),
  };
};

exports.reclasificarProduccion = async (currentUser, payload = {}, options = {}) => {
  return withTransaction(options, async (transaction) => {
    const detalleId = asPositiveInteger(payload.produccion_detalle_origen_id, "produccion_detalle_origen_id");
    const detalle = await resolveDetalleOrigen(detalleId, transaction);
    const clasificacionOrigen = normalizeClasificacion(
      payload.clasificacion_origen || detalle.clasificacion,
      "clasificacion_origen"
    );
    const clasificacionDestino = normalizeClasificacion(payload.clasificacion_destino, "clasificacion_destino");
    const cantidad = asPositiveNumber(payload.cantidad, "cantidad");
    const loteDestinoId = asPositiveInteger(payload.lote_id || detalle.produccion.lote_id, "lote_id");
    const loteOrigenId = detalle.produccion.lote_id;

    if (clasificacionOrigen === clasificacionDestino && Number(loteDestinoId) === Number(loteOrigenId)) {
      throw badRequest("La reclasificacion debe cambiar clasificacion o lote");
    }

    const loteDestino = await resolveLote(loteDestinoId, transaction);
    const loteOrigen = await resolveLote(loteOrigenId, transaction);
    await assertFincaScope(currentUser, loteOrigen.finca_id, { transaction });
    if (Number(loteOrigen.finca_id) !== Number(loteDestino.finca_id)) {
      throw badRequest("No se permite mover produccion entre lotes de distintas fincas");
    }

    if (payload.lote_origen_id && Number(payload.lote_origen_id) !== Number(loteOrigenId)) {
      throw badRequest("El origen de la reclasificacion debe coincidir con el lote base del detalle");
    }

    const movimientos = await getMovimientosForDetalle(detalleId, transaction);
    const disponible = computeRootAvailability({
      detalle,
      movimientos,
      clasificacionOrigen,
    });

    if (cantidad > disponible + 1e-9) {
      throw badRequest(`No existe stock suficiente en la clasificacion origen. Disponible: ${qtyString(disponible)}`);
    }

    const movimiento = await models.ProduccionMovimiento.create(
      {
        produccion_detalle_origen_id: detalle.id,
        lote_id: loteDestinoId,
        clasificacion_origen: clasificacionOrigen,
        clasificacion_destino: clasificacionDestino,
        cantidad: qtyString(cantidad),
        tipo_movimiento: TIPOS_MOVIMIENTO.RECLASIFICACION,
        referencia_tipo: payload.referencia_tipo || REFERENCIAS.MANUAL,
        referencia_id: payload.referencia_id ?? null,
        usuario_id: getActorId(currentUser),
        fecha: payload.fecha || new Date(),
        observacion: asTrimmedText(payload.observacion, "observacion", { fallback: null }),
      },
      { transaction }
    );

    await markProduccionAsAdjusted(detalle.produccion_id, transaction);

    return {
      movimiento: mapMovement(movimiento),
      disponible_origen_restante: qtyString(disponible - cantidad),
    };
  });
};

exports.obtenerDisponibilidadComercialPorDetalle = async (payload = {}, options = {}) => {
  const detalleId = asPositiveInteger(payload.produccion_detalle_origen_id, "produccion_detalle_origen_id");
  const clasificacion = normalizeClasificacion(payload.clasificacion, "clasificacion");

  const transaction = options?.transaction || options?.t;
  const detalle = await resolveDetalleOrigen(detalleId, transaction);
  const movimientos = await getMovimientosForDetalle(detalleId, transaction);
  const stockActual = computeRootAvailability({
    detalle,
    movimientos,
    clasificacionOrigen: clasificacion,
  });
  const comprometido = await resolveCommercialCommitmentByDetalle({
    detalleId,
    clasificacion,
    transaction,
  });
  const disponible = roundQty(Math.max(0, stockActual - comprometido));

  return {
    produccion_detalle_origen_id: detalleId,
    lote_id: Number(detalle.produccion?.lote_id || 0),
    clasificacion,
    stock_actual: stockActual,
    comprometido_ventas: comprometido,
    disponible_ventas: disponible,
  };
};

exports.registrarDevolucionDesdeVenta = async (currentUser, payload = {}, options = {}) => {
  return withTransaction(options, async (transaction) => {
    const ventaId = asPositiveInteger(payload.venta_id, "venta_id");
    const detalleId = asPositiveInteger(payload.produccion_detalle_origen_id, "produccion_detalle_origen_id");
    const entregaDetalleId = asPositiveInteger(payload.entrega_detalle_id, "entrega_detalle_id");
    const cantidad = asPositiveNumber(payload.cantidad, "cantidad");

    const venta = payload.venta || await models.Venta.findByPk(ventaId, {
      transaction,
      lock: transaction?.LOCK?.UPDATE,
    });

    if (!venta) throw notFound("Venta no encontrada");
    if (!["LIQUIDADA", "FACTURADA", "CON_AJUSTES"].includes(String(venta.estado || ""))) {
      throw conflict("La devolucion solo puede registrarse sobre ventas liquidadas o facturadas");
    }

    const tipoVenta = normalizeClasificacion(venta.tipo_venta, "tipo_venta");
    const clasificacionOrigen = normalizeClasificacion(
      payload.clasificacion_origen || tipoVenta,
      "clasificacion_origen"
    );
    if (clasificacionOrigen !== tipoVenta) {
      throw badRequest("La devolucion comercial debe usar como origen la clasificacion de la venta");
    }

    const clasificacionDestino = normalizeClasificacion(payload.clasificacion_destino, "clasificacion_destino");
    const destinosPermitidos = normalizeAllowedDestinations(clasificacionOrigen);
    if (!destinosPermitidos.includes(clasificacionDestino)) {
      throw badRequest("La devolucion comercial no permite ese destino");
    }

    const entregaDetalle = await resolveSaleDeliveryLine({
      ventaId,
      detalleId,
      entregaDetalleId,
      transaction,
    });
    if (!entregaDetalle) {
      throw badRequest("El origen indicado no pertenece a la entrega de esta venta");
    }
    if (Number(entregaDetalle.id) !== Number(entregaDetalleId)) {
      throw badRequest("entrega_detalle_id no corresponde a la linea entregada");
    }
    if (Number(entregaDetalle.produccion_detalle_origen_id) !== Number(detalleId)) {
      throw badRequest("entrega_detalle_id no corresponde al produccion_detalle_origen_id");
    }

    const loteOrigenId = Number(entregaDetalle.lote_id);
    const loteDestinoId = loteOrigenId;
    const devueltoPrevio = await resolveReturnedBySaleDeliveryLine({
      ventaId,
      entregaDetalleId,
      transaction,
    });
    const entregado = Number(entregaDetalle.cantidad_gavetas || 0);
    if (devueltoPrevio + cantidad > entregado + 1e-9) {
      throw badRequest(`La devolucion excede lo entregado para el origen ${detalleId}`);
    }

    const detalle = await resolveDetalleOrigen(detalleId, transaction);
    if (Number(detalle.produccion?.lote_id || 0) !== loteOrigenId) {
      throw badRequest("produccion_detalle_origen_id debe pertenecer al lote entregado");
    }

    const movimientos = await getMovimientosForDetalle(detalle.id, transaction);
    const stockActual = computeRootAvailability({
      detalle,
      movimientos,
      clasificacionOrigen,
    });
    if (cantidad > stockActual + 1e-9) {
      throw badRequest(`No existe stock raiz suficiente. Disponible: ${qtyString(stockActual)}`);
    }

    const movimiento = await models.ProduccionMovimiento.create(
      {
        produccion_detalle_origen_id: detalle.id,
        lote_id: loteDestinoId,
        clasificacion_origen: clasificacionOrigen,
        clasificacion_destino: clasificacionDestino,
        cantidad: qtyString(cantidad),
        tipo_movimiento: TIPOS_MOVIMIENTO.DEVOLUCION,
        referencia_tipo: REFERENCIAS.VENTA,
        referencia_id: ventaId,
        usuario_id: getActorId(currentUser),
        fecha: payload.fecha || new Date(),
        observacion: asTrimmedText(payload.observacion, "observacion", { fallback: null }),
      },
      { transaction }
    );

    await markProduccionAsAdjusted(detalle.produccion_id, transaction);

    return {
      movimiento: mapMovement(movimiento),
      venta_id: ventaId,
      lote_origen_id: loteOrigenId,
      lote_destino_id: loteDestinoId,
    };
  });
};

exports.obtenerStockProduccion = async (filters = {}, options = {}) => {
  const transaction = options?.transaction || options?.t;
  if (options.currentUser && filters.lote_id) {
    await assertCurrentUserCanOperateLote(options.currentUser, filters.lote_id, { transaction });
  }

  const ledger = await buildProductionLedger(filters, transaction);
  if (!options.currentUser || filters.lote_id) {
    return ledger;
  }

  const scopedFincaIds = await listScopedFincaIds(options.currentUser, { transaction });
  if (!scopedFincaIds.length) {
    return { rows: [], resumenPorLote: {}, movimientos: [] };
  }

  const lotes = await models.Lote.findAll({
    where: { finca_id: { [Op.in]: scopedFincaIds } },
    attributes: ["id"],
    transaction,
  });
  const allowedLoteIds = new Set(lotes.map((lote) => Number(lote.id)));
  const rows = ledger.rows.filter((row) => allowedLoteIds.has(Number(row.lote_id)));
  const resumenPorLote = Object.fromEntries(
    Object.entries(ledger.resumenPorLote).filter(([loteId]) => allowedLoteIds.has(Number(loteId)))
  );
  const movimientos = ledger.movimientos.filter((movimiento) =>
    allowedLoteIds.has(Number(movimiento.detalleOrigen?.produccion?.lote_id || 0))
  );

  return { rows, resumenPorLote, movimientos };
};

exports.obtenerDisponibilidadVentaPorLote = async (loteId, options = {}) => {
  const loteNum = asPositiveInteger(loteId, "lote_id");
  const transaction = options?.transaction || options?.t;
  if (options.currentUser) {
    await assertCurrentUserCanOperateLote(options.currentUser, loteNum, { transaction });
  }
  const { resumenPorLote, movimientos } = await buildProductionLedger({ lote_id: loteNum }, transaction);
  const summary = resumenPorLote[String(loteNum)] || {
    exportacion: { producido_inicial: "0.000", stock_actual: "0.000", comprometido_ventas: "0.000", disponible_ventas: "0.000" },
    nacional: { producido_inicial: "0.000", stock_actual: "0.000", comprometido_ventas: "0.000", disponible_ventas: "0.000" },
    rechazo: { producido_inicial: "0.000", stock_actual: "0.000", comprometido_ventas: "0.000", disponible_ventas: "0.000" },
  };

  let devolucionExpExp = 0;
  let devolucionExpNac = 0;
  let devolucionNacNac = 0;
  let devolucionNacRech = 0;
  let rechazoPorDevolucion = 0;

  for (const movimiento of movimientos) {
    const loteOrigen = Number(movimiento.detalleOrigen?.produccion?.lote_id || 0);
    if (loteOrigen !== loteNum) continue;
    if (movimiento.referencia_tipo !== REFERENCIAS.VENTA) continue;

    const qty = Number(movimiento.cantidad || 0);
    if (movimiento.clasificacion_origen === CLASIFICACIONES.EXPORTACION && movimiento.clasificacion_destino === CLASIFICACIONES.EXPORTACION) {
      devolucionExpExp += qty;
    }
    if (movimiento.clasificacion_origen === CLASIFICACIONES.EXPORTACION && movimiento.clasificacion_destino === CLASIFICACIONES.NACIONAL) {
      devolucionExpNac += qty;
    }
    if (movimiento.clasificacion_origen === CLASIFICACIONES.NACIONAL && movimiento.clasificacion_destino === CLASIFICACIONES.NACIONAL) {
      devolucionNacNac += qty;
    }
    if (movimiento.clasificacion_origen === CLASIFICACIONES.NACIONAL && movimiento.clasificacion_destino === CLASIFICACIONES.RECHAZO) {
      devolucionNacRech += qty;
      rechazoPorDevolucion += qty;
    }
  }

  return {
    exportacion_inicial: ventaQtyString(summary.exportacion.producido_inicial),
    nacional_inicial: ventaQtyString(summary.nacional.producido_inicial),
    rechazo_inicial_cosecha: ventaQtyString(summary.rechazo.producido_inicial),
    entregas_exportacion: ventaQtyString(summary.exportacion.comprometido_ventas),
    entregas_nacional: ventaQtyString(summary.nacional.comprometido_ventas),
    devolucion_exportacion_a_exportacion: ventaQtyString(devolucionExpExp),
    devolucion_exportacion_a_nacional: ventaQtyString(devolucionExpNac),
    devolucion_nacional_a_nacional: ventaQtyString(devolucionNacNac),
    devolucion_nacional_a_rechazo: ventaQtyString(devolucionNacRech),
    exportacion_disponible: ventaQtyString(summary.exportacion.disponible_ventas),
    nacional_disponible: ventaQtyString(summary.nacional.disponible_ventas),
    rechazo_disponible: ventaQtyString(summary.rechazo.disponible_ventas),
    rechazo_por_devolucion_comercial: ventaQtyString(rechazoPorDevolucion),
    rechazo_acumulado: ventaQtyString(summary.rechazo.stock_actual),
    merma_acumulada: "0.00",
    exportacion_stock_actual: ventaQtyString(summary.exportacion.stock_actual),
    nacional_stock_actual: ventaQtyString(summary.nacional.stock_actual),
    rechazo_stock_actual: ventaQtyString(summary.rechazo.stock_actual),
  };
};

exports.constants = {
  CLASIFICACIONES,
  DEVOLUCIONES_COMERCIALES_PERMITIDAS,
  ESTADOS_PRODUCCION,
  TIPOS_MOVIMIENTO,
  REFERENCIAS,
  DETALLE_ZERO_POLICY: "SOLO_POSITIVOS_CON_CEROS_DERIVADOS",
};
