const { Op } = require("sequelize");
const { models, sequelize } = require("../../db");
const notif = require("../notificaciones/notificaciones.service");
const units = require("../../utils/units");

const RESULTADOS_RESERVA = Object.freeze({
  EXITOSA: "EXITOSA",
  PARCIAL: "PARCIAL",
  BLOQUEADA: "BLOQUEADA",
});

const RESULTADOS_CONFIRMACION = Object.freeze({
  CONFIRMADO: "CONFIRMADO",
  MANUAL_REQUIRED: "MANUAL_REQUIRED",
  ERROR: "ERROR",
});

const RESERVA_ESTADOS = Object.freeze({
  ACTIVA: "ACTIVA",
  PARCIAL: "PARCIAL",
  CONSUMIDA: "CONSUMIDA",
  LIBERADA: "LIBERADA",
  CANCELADA: "CANCELADA",
});

const CONSUMO_ESTADOS = Object.freeze({
  REGISTRADO: "REGISTRADO",
  CONFIRMADO: "CONFIRMADO",
  RECHAZADO: "RECHAZADO",
});

const LEGACY_INPUT_TYPES = new Set(["ENTRADA", "ENTRADA_COMPRA", "AJUSTE_ENTRADA"]);
const LEGACY_OUTPUT_TYPES = new Set(["SALIDA", "AJUSTE_SALIDA", "BAJA"]);
const QTY_SCALE = 3;
const COST_SCALE = 4;
const VALUE_SCALE = QTY_SCALE + COST_SCALE;

function badRequest(message = "Solicitud inválida") {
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

function deprecated(message = "Endpoint obsoleto en el dominio simplificado") {
  const error = new Error(message);
  error.status = 410;
  error.code = "DEPRECATED";
  return error;
}

function roundQty(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 1000) / 1000;
}

function qtyString(value) {
  return roundQty(value).toFixed(3);
}

function roundCost(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 10000) / 10000;
}

function costString(value) {
  return roundCost(value).toFixed(4);
}

function asPositiveNumber(value, fieldName) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    throw badRequest(`${fieldName} debe ser mayor a 0`);
  }
  return roundQty(number);
}

function asNonNegativeNumber(value, fieldName) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    throw badRequest(`${fieldName} debe ser mayor o igual a 0`);
  }
  return roundQty(number);
}

function asNonNegativeCost(value, fieldName) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    throw badRequest(`${fieldName} debe ser mayor o igual a 0`);
  }
  return roundCost(number);
}

function asTrimmedText(value) {
  const text = String(value ?? "").trim();
  return text || null;
}

function getActorId(actor) {
  if (actor == null) return null;
  if (typeof actor === "object") {
    return actor.sub ?? actor.id ?? actor.usuario_id ?? null;
  }
  return actor;
}

function getItemPhysicalStock(item) {
  return roundQty(item?.stock_fisico ?? item?.stock_actual ?? 0);
}

function getItemReservedStock(item) {
  return roundQty(item?.stock_reservado ?? 0);
}

function getItemAvailableStock(item) {
  return roundQty(getItemPhysicalStock(item) - getItemReservedStock(item));
}

function getItemAverageCost(item) {
  return roundCost(item?.costo_promedio ?? 0);
}

function setPhysicalStock(item, value) {
  const normalized = qtyString(value);
  item.stock_fisico = normalized;
  item.stock_actual = normalized;
}

function setReservedStock(item, value) {
  item.stock_reservado = qtyString(value);
}

function normalizeDecimalInput(value, fieldName = "valor") {
  const raw = String(value ?? "").trim().replace(",", ".");
  if (!raw) {
    throw badRequest(`${fieldName} es obligatorio`);
  }
  if (!/^-?\d+(\.\d+)?$/.test(raw)) {
    throw badRequest(`${fieldName} invalido`);
  }
  return raw;
}

function toScaledBigInt(value, scale, fieldName = "valor") {
  const raw = normalizeDecimalInput(value, fieldName);
  const negative = raw.startsWith("-");
  const unsigned = negative ? raw.slice(1) : raw;
  const [intPart = "0", decimals = ""] = unsigned.split(".");
  const paddedDecimals = `${decimals}${"0".repeat(scale)}`.slice(0, scale);
  const digits = `${intPart}${paddedDecimals}`.replace(/^0+(?=\d)/, "");
  const parsed = BigInt(digits || "0");
  return negative ? -parsed : parsed;
}

function formatScaledBigInt(value, scale) {
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const raw = absolute.toString().padStart(scale + 1, "0");
  const integerPart = raw.slice(0, raw.length - scale);
  const decimalPart = raw.slice(raw.length - scale);
  return `${negative ? "-" : ""}${integerPart}.${decimalPart}`;
}

function divideRoundHalfUp(numerator, denominator, fieldName = "division") {
  if (denominator === 0n) {
    throw conflict(`${fieldName} con divisor cero`);
  }

  if (numerator >= 0n) {
    return (numerator + (denominator / 2n)) / denominator;
  }

  return -(((-numerator) + (denominator / 2n)) / denominator);
}

function getItemQuantityInt(item) {
  return toScaledBigInt(qtyString(getItemPhysicalStock(item)), QTY_SCALE, "stock_fisico");
}

function getItemAverageCostInt(item) {
  return toScaledBigInt(costString(getItemAverageCost(item)), COST_SCALE, "costo_promedio");
}

function getItemMeta(item) {
  if (!item?.meta || typeof item.meta !== "object" || Array.isArray(item.meta)) {
    return {};
  }
  return item.meta;
}

function getItemExactInventoryValueInt(item) {
  const exactValue = getItemMeta(item).valor_inventario_exacto;
  if (exactValue != null) {
    return toScaledBigInt(exactValue, VALUE_SCALE, "valor_inventario_exacto");
  }
  return getItemQuantityInt(item) * getItemAverageCostInt(item);
}

function setItemExactInventoryValue(item, valueInt) {
  item.meta = {
    ...getItemMeta(item),
    valor_inventario_exacto: formatScaledBigInt(valueInt, VALUE_SCALE),
  };
}

function getItemInventoryValueInt(item) {
  return getItemExactInventoryValueInt(item);
}

function buildValuationSnapshot({
  quantityInt,
  averageCostBeforeInt,
  averageCostAfterInt,
  valueBeforeInt,
  valueDeltaInt,
  valueAfterInt,
}) {
  return {
    metodo: "PROMEDIO_PONDERADO",
    cantidad_valorizada: formatScaledBigInt(quantityInt, QTY_SCALE),
    costo_promedio_antes: formatScaledBigInt(averageCostBeforeInt, COST_SCALE),
    costo_promedio_despues: formatScaledBigInt(averageCostAfterInt, COST_SCALE),
    valor_total_antes: formatScaledBigInt(valueBeforeInt, VALUE_SCALE),
    valor_movimiento: formatScaledBigInt(valueDeltaInt, VALUE_SCALE),
    valor_total_despues: formatScaledBigInt(valueAfterInt, VALUE_SCALE),
  };
}

function getItemDomainType(item) {
  return item?.categoria === "Insumo" ? "INSUMO" : "HERRAMIENTA";
}

function isConsumable(item) {
  return getItemDomainType(item) === "INSUMO";
}

function mapMovementTypeFromLegacy(legacyType) {
  switch (legacyType) {
    case "ENTRADA":
    case "ENTRADA_COMPRA":
      return "INGRESO";
    case "SALIDA":
      return "CONSUMO";
    case "BAJA":
      return "MERMA";
    case "PRESTAMO_SALIDA":
      return "ASIGNACION_HERRAMIENTA";
    case "PRESTAMO_DEVUELTA":
      return "DEVOLUCION_HERRAMIENTA";
    case "AJUSTE_ENTRADA":
    case "AJUSTE_SALIDA":
    default:
      return "AJUSTE";
  }
}

function mapLegacyTypeFromAdjustment({ tipo, tipo_movimiento, cantidad }) {
  if (tipo) return tipo;

  switch (tipo_movimiento) {
    case "INGRESO":
      return "AJUSTE_ENTRADA";
    case "CONSUMO":
      return "SALIDA";
    case "MERMA":
      return "BAJA";
    case "AJUSTE":
      return Number(cantidad) >= 0 ? "AJUSTE_ENTRADA" : "AJUSTE_SALIDA";
    default:
      throw badRequest("tipo o tipo_movimiento inválido");
  }
}

async function withTransaction(options, work) {
  const transaction = options?.transaction || options?.t;
  if (transaction) return work(transaction);
  return sequelize.transaction(work);
}

async function resolveUnidadId({ unidadId, unidadCodigo, transaction }) {
  if (unidadId) return Number(unidadId);
  const codigo = asTrimmedText(unidadCodigo);
  if (!codigo) return null;

  const unidad = await models.Unidad.findOne({
    where: { codigo },
    transaction,
  });
  if (!unidad) throw badRequest(`Unidad no encontrada: ${codigo}`);
  return Number(unidad.id);
}

async function attachUnidadToItems(itemsOrItem, transaction) {
  const items = Array.isArray(itemsOrItem)
    ? itemsOrItem.filter(Boolean)
    : itemsOrItem ? [itemsOrItem] : [];

  if (!items.length) return itemsOrItem;
  if (!models.Unidad?.findAll) return itemsOrItem;

  const unidadIds = [...new Set(
    items
      .map((item) => Number(item?.unidad_id || 0))
      .filter((unidadId) => Number.isInteger(unidadId) && unidadId > 0)
  )];

  const unidadMap = new Map();
  if (unidadIds.length) {
    const unidades = await models.Unidad.findAll({
      where: { id: unidadIds },
      attributes: ["id", "codigo", "nombre"],
      transaction,
    });
    for (const unidad of unidades) {
      unidadMap.set(Number(unidad.id), unidad);
    }
  }

  for (const item of items) {
    item.Unidad = unidadMap.get(Number(item.unidad_id)) || item.Unidad || null;
  }

  return itemsOrItem;
}

async function findInventarioItemForUpdate(itemId, transaction) {
  const item = await models.InventarioItem.findByPk(itemId, {
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });
  if (!item) throw notFound(`Item ${itemId} no encontrado`);
  await attachUnidadToItems(item, transaction);
  return item;
}

async function getFactorDinamico(unidadIdOrigen, unidadIdDestino) {
  if (!unidadIdOrigen || !unidadIdDestino) return 1;
  if (String(unidadIdOrigen) === String(unidadIdDestino)) return 1;

  const [unidadOrigen, unidadDestino] = await Promise.all([
    models.Unidad.findByPk(unidadIdOrigen),
    models.Unidad.findByPk(unidadIdDestino),
  ]);

  if (!unidadOrigen || !unidadDestino) {
    throw badRequest("Unidades no encontradas para conversión");
  }

  try {
    return units.getFactorConversion(unidadOrigen.codigo, unidadDestino.codigo);
  } catch (_error) {
    throw badRequest(`No existe conversión válida entre ${unidadOrigen.codigo} y ${unidadDestino.codigo}`);
  }
}

function mapInventarioItem(item) {
  if (!item) return null;

  return {
    id: item.id,
    nombre: item.nombre,
    categoria: item.categoria,
    tipo: getItemDomainType(item),
    unidad_id: item.unidad_id,
    unidad: item.Unidad?.codigo ?? item.unidad ?? null,
    estado: item.activo ? "ACTIVO" : "INACTIVO",
    activo: item.activo,
    stock_actual: qtyString(getItemPhysicalStock(item)),
    stock_fisico: qtyString(getItemPhysicalStock(item)),
    stock_reservado: qtyString(getItemReservedStock(item)),
    stock_disponible: qtyString(getItemAvailableStock(item)),
    stock_total: qtyString(getItemPhysicalStock(item)),
    stock_minimo: item.stock_minimo != null ? qtyString(item.stock_minimo) : qtyString(0),
    costo_promedio: Number(item.costo_promedio ?? 0).toFixed(4),
    fabricante: item.meta?.fabricante || null,
    created_at: item.created_at,
    updated_at: item.updated_at,
  };
}

function mapMovimiento(movimiento) {
  if (!movimiento) return null;

  return {
    id: movimiento.id,
    item_id: movimiento.item_id,
    item: movimiento.InventarioItem?.nombre || null,
    tipo_movimiento: movimiento.tipo_movimiento,
    tipo: movimiento.tipo,
    cantidad: movimiento.cantidad,
    unidad: movimiento.Unidad?.codigo || null,
    stock_antes: movimiento.stock_antes,
    stock_despues: movimiento.stock_despues,
    origen_tipo: movimiento.origen_tipo,
    origen_id: movimiento.origen_id,
    usuario_id: movimiento.usuario_id,
    fecha: movimiento.fecha,
    observacion: movimiento.observacion || movimiento.motivo || null,
    referencia: movimiento.referencia,
  };
}

async function aplicarValorizacionIngresoInternal({
  transaction,
  item,
  tipo,
  cantidad,
  costoUnitario,
  unidadId,
  motivo,
  referencia = {},
  usuarioId = null,
}) {
  if (!item?.id) throw badRequest("item es obligatorio");

  const normalizedQty = asPositiveNumber(cantidad, "cantidad");
  const normalizedCost = asNonNegativeCost(costoUnitario, "costo_unitario");
  const quantityInt = toScaledBigInt(qtyString(normalizedQty), QTY_SCALE, "cantidad");
  const unitCostInt = toScaledBigInt(costString(normalizedCost), COST_SCALE, "costo_unitario");
  const previousQtyInt = getItemQuantityInt(item);
  const previousAverageCostInt = getItemAverageCostInt(item);
  const previousValueInt = getItemInventoryValueInt(item);
  const movementValueInt = quantityInt * unitCostInt;
  const nextQtyInt = previousQtyInt + quantityInt;
  const nextValueInt = previousValueInt + movementValueInt;
  const nextAverageCostInt = nextQtyInt === 0n
    ? 0n
    : divideRoundHalfUp(nextValueInt, nextQtyInt, "costo_promedio");

  const movimiento = await moverStock({
    transaction,
    item,
    tipo,
    cantidad: normalizedQty,
    unidad_id: unidadId || item.unidad_id,
    motivo,
    referencia: {
      ...referencia,
      valorizacion: buildValuationSnapshot({
        quantityInt,
        averageCostBeforeInt: previousAverageCostInt,
        averageCostAfterInt: nextAverageCostInt,
        valueBeforeInt: previousValueInt,
        valueDeltaInt: movementValueInt,
        valueAfterInt: nextValueInt,
      }),
    },
    usuario_id: usuarioId,
  });

  item.costo_promedio = formatScaledBigInt(nextAverageCostInt, COST_SCALE);
  setItemExactInventoryValue(item, nextValueInt);
  await item.save({ transaction });

  return {
    ...movimiento,
    costo_promedio_antes: formatScaledBigInt(previousAverageCostInt, COST_SCALE),
    costo_promedio: formatScaledBigInt(nextAverageCostInt, COST_SCALE),
    valor_movimiento: formatScaledBigInt(movementValueInt, VALUE_SCALE),
  };
}

async function revertirValorizacionIngresoInternal({
  transaction,
  item,
  tipo,
  cantidad,
  costoUnitario,
  unidadId,
  motivo,
  referencia = {},
  usuarioId = null,
}) {
  if (!item?.id) throw badRequest("item es obligatorio");

  const normalizedQty = asPositiveNumber(cantidad, "cantidad");
  const normalizedCost = asNonNegativeCost(costoUnitario, "costo_unitario");
  const quantityInt = toScaledBigInt(qtyString(normalizedQty), QTY_SCALE, "cantidad");
  const unitCostInt = toScaledBigInt(costString(normalizedCost), COST_SCALE, "costo_unitario");
  const previousQtyInt = getItemQuantityInt(item);
  const previousAverageCostInt = getItemAverageCostInt(item);
  const previousValueInt = getItemInventoryValueInt(item);
  const movementValueInt = quantityInt * unitCostInt;
  const nextQtyInt = previousQtyInt - quantityInt;
  const nextValueInt = previousValueInt - movementValueInt;

  if (nextQtyInt < 0n) {
    throw conflict("La reversión dejaría stock negativo");
  }
  if (nextValueInt < 0n) {
    throw conflict("La reversión dejaría valorización negativa");
  }

  let nextAverageCostInt = 0n;
  if (nextQtyInt === 0n) {
    if (nextValueInt !== 0n) {
      throw conflict("La reversión no puede restaurar exactamente el costo promedio previo");
    }
  } else {
    nextAverageCostInt = divideRoundHalfUp(nextValueInt, nextQtyInt, "costo_promedio");
  }

  const movimiento = await moverStock({
    transaction,
    item,
    tipo,
    cantidad: normalizedQty,
    unidad_id: unidadId || item.unidad_id,
    motivo,
    referencia: {
      ...referencia,
      valorizacion: buildValuationSnapshot({
        quantityInt,
        averageCostBeforeInt: previousAverageCostInt,
        averageCostAfterInt: nextAverageCostInt,
        valueBeforeInt: previousValueInt,
        valueDeltaInt: -movementValueInt,
        valueAfterInt: nextValueInt,
      }),
    },
    usuario_id: usuarioId,
  });

  item.costo_promedio = formatScaledBigInt(nextAverageCostInt, COST_SCALE);
  setItemExactInventoryValue(item, nextValueInt);
  await item.save({ transaction });

  return {
    ...movimiento,
    costo_promedio_antes: formatScaledBigInt(previousAverageCostInt, COST_SCALE),
    costo_promedio: formatScaledBigInt(nextAverageCostInt, COST_SCALE),
    valor_movimiento: formatScaledBigInt(-movementValueInt, VALUE_SCALE),
  };
}

async function crearMovimientoInventarioInternal({
  transaction,
  item,
  tipoMovimiento,
  legacyType,
  cantidad,
  unidadId,
  stockAntes,
  stockDespues,
  origenTipo,
  origenId,
  usuarioId,
  observacion,
  referencia = {},
  loteId = null,
  factor = null,
  cantidadEnBase = null,
}) {
  if (!item?.id) throw badRequest("item es obligatorio para crear movimiento");
  if (!legacyType) throw badRequest("legacyType es obligatorio para crear movimiento");

  const resolvedUnidadId = Number(unidadId || item.unidad_id);
  const factorAplicado = factor ?? await getFactorDinamico(resolvedUnidadId, item.unidad_id);
  const cantidadDeclarada = asPositiveNumber(cantidad, "cantidad");
  const cantidadBase = cantidadEnBase ?? roundQty(cantidadDeclarada * factorAplicado);
  const beforeStock = qtyString(stockAntes ?? getItemPhysicalStock(item));
  const afterStock = qtyString(stockDespues ?? getItemPhysicalStock(item));
  const referenciaCompleta = {
    ...(referencia || {}),
    origen_tipo: origenTipo ?? referencia?.origen_tipo ?? referencia?.referencia_tipo ?? null,
    origen_id: origenId ?? referencia?.origen_id ?? referencia?.referencia_id ?? null,
    usuario_id: usuarioId ?? referencia?.usuario_id ?? null,
  };

  return models.InventarioMovimiento.create({
    item_id: item.id,
    lote_id: loteId,
    tipo_movimiento: tipoMovimiento || mapMovementTypeFromLegacy(legacyType),
    tipo: legacyType,
    cantidad: qtyString(cantidadDeclarada),
    unidad_id: resolvedUnidadId,
    factor_a_unidad_base: Number(factorAplicado).toFixed(8),
    cantidad_en_base: qtyString(cantidadBase),
    stock_antes: beforeStock,
    stock_despues: afterStock,
    stock_resultante: afterStock,
    origen_tipo: referenciaCompleta.origen_tipo,
    origen_id: referenciaCompleta.origen_id,
    usuario_id: referenciaCompleta.usuario_id,
    fecha: new Date(),
    observacion: observacion || null,
    motivo: observacion || null,
    referencia: referenciaCompleta,
  }, { transaction });
}

async function maybeEmitLowStockAlert(item) {
  if (!item?.activo) return;
  const currentStock = getItemPhysicalStock(item);
  const minimumStock = roundQty(item.stock_minimo || 0);

  if (currentStock >= minimumStock) return;

  try {
    await notif.crearParaRoles(["Propietario", "Tecnico"], {
      tipo: "Inventario",
      titulo: `Stock bajo: ${item.nombre}`,
      mensaje: `Quedan ${qtyString(currentStock)}`,
      referencia: { item_id: item.id, categoria: item.categoria },
      prioridad: "Alerta",
      dedupe: {
        windowMs: 6 * 60 * 60 * 1000,
        match: { item_id: item.id },
      },
    });
  } catch (_error) {
    // No romper flujo principal por una falla de notificaciones.
  }
}

async function moverStock({
  t,
  transaction,
  item,
  tipo,
  cantidad,
  unidad_id,
  motivo,
  referencia,
  usuario_id,
}) {
  if (!item) throw badRequest("item es obligatorio");

  const tx = transaction || t;
  const unidadId = await resolveUnidadId({
    unidadId: unidad_id || item.unidad_id,
    unidadCodigo: referencia?.unidad,
    transaction: tx,
  });
  const factor = await getFactorDinamico(unidadId, item.unidad_id);
  const cantidadDeclarada = asPositiveNumber(cantidad, "cantidad");
  const cantidadBase = roundQty(cantidadDeclarada * factor);
  const cantidadBaseInt = toScaledBigInt(qtyString(cantidadBase), QTY_SCALE, "cantidad");
  const stockAntesInt = getItemQuantityInt(item);
  const valueAntesInt = getItemInventoryValueInt(item);
  const stockAntes = getItemPhysicalStock(item);
  let stockDespues = stockAntes;
  let valueDespuesInt = valueAntesInt;

  if (LEGACY_INPUT_TYPES.has(tipo)) {
    stockDespues = roundQty(stockAntes + cantidadBase);
    if (!referencia?.valorizacion) {
      if (stockAntesInt === 0n) {
        valueDespuesInt = valueAntesInt;
      } else {
        const averageCostInt = divideRoundHalfUp(valueAntesInt, stockAntesInt, "costo_promedio");
        valueDespuesInt = valueAntesInt + (cantidadBaseInt * averageCostInt);
      }
    }
  } else if (LEGACY_OUTPUT_TYPES.has(tipo)) {
    stockDespues = roundQty(stockAntes - cantidadBase);
    if (stockDespues < 0) {
      throw badRequest(`Stock insuficiente. Tienes ${qtyString(stockAntes)}, intentas sacar ${qtyString(cantidadBase)}.`);
    }
    if (stockAntesInt > 0n) {
      const movementValueInt = divideRoundHalfUp(valueAntesInt * cantidadBaseInt, stockAntesInt, "valor_salida");
      valueDespuesInt = valueAntesInt - movementValueInt;
      if (valueDespuesInt < 0n) {
        throw conflict("La salida dejaría valorización negativa");
      }
    } else {
      valueDespuesInt = 0n;
    }
  }

  if (LEGACY_INPUT_TYPES.has(tipo) || LEGACY_OUTPUT_TYPES.has(tipo)) {
    setPhysicalStock(item, stockDespues);
    setItemExactInventoryValue(item, valueDespuesInt);
    await item.save({ transaction: tx });
  }

  const movimiento = await crearMovimientoInventarioInternal({
    transaction: tx,
    item,
    tipoMovimiento: mapMovementTypeFromLegacy(tipo),
    legacyType: tipo,
    cantidad: cantidadDeclarada,
    unidadId,
    factor,
    cantidadEnBase: cantidadBase,
    stockAntes,
    stockDespues,
    origenTipo: referencia?.origen_tipo ?? referencia?.referencia_tipo ?? null,
    origenId: referencia?.origen_id ?? referencia?.referencia_id ?? null,
    usuarioId: referencia?.usuario_id ?? usuario_id ?? null,
    observacion: motivo || null,
    referencia,
  });

  await maybeEmitLowStockAlert(item);

  return {
    movimiento_id: movimiento.id,
    stock_actual: qtyString(getItemPhysicalStock(item)),
    stock_fisico: qtyString(getItemPhysicalStock(item)),
    stock_reservado: qtyString(getItemReservedStock(item)),
    stock_disponible: qtyString(getItemAvailableStock(item)),
  };
}

async function lockInventarioItemsByIds(ids, transaction) {
  if (!ids.length) return [];
  const items = await models.InventarioItem.findAll({
    where: { id: ids },
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });
  await attachUnidadToItems(items, transaction);
  return items;
}

async function lockTaskItemsByIds(ids, transaction) {
  if (!ids.length || !models.TareaItem?.findAll) return [];
  return models.TareaItem.findAll({
    where: { id: ids },
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });
}

async function buildReservationContexts({ tareaId, items, transaction }) {
  const taskItemIds = items.map((item) => Number(item?.tarea_item_id || 0)).filter((id) => id > 0);
  const explicitItemIds = items.map((item) => Number(item?.item_id || 0)).filter((id) => id > 0);

  const taskItems = await lockTaskItemsByIds([...new Set(taskItemIds)], transaction);
  const taskItemMap = new Map(taskItems.map((taskItem) => [Number(taskItem.id), taskItem]));

  const inventarioIds = [
    ...new Set([
      ...explicitItemIds,
      ...taskItems.map((taskItem) => Number(taskItem.item_id)),
    ]),
  ];
  const inventarioItems = await lockInventarioItemsByIds(inventarioIds, transaction);
  const inventarioMap = new Map(inventarioItems.map((item) => [Number(item.id), item]));

  return items.map((raw, idx) => {
    const taskItemId = Number(raw?.tarea_item_id || 0) || null;
    const tareaItem = taskItemId ? taskItemMap.get(taskItemId) : null;
    const itemId = Number(raw?.item_id || tareaItem?.item_id || 0);
    const inventarioItem = inventarioMap.get(itemId);
    if (!inventarioItem) {
      throw badRequest(`Item de inventario no encontrado en la posición ${idx + 1}`);
    }

    if (tareaItem && Number(tareaItem.tarea_id) !== Number(tareaId)) {
      throw badRequest(`tarea_item_id ${taskItemId} no pertenece a tarea_id ${tareaId}`);
    }

    return {
      raw,
      idx,
      tareaItem,
      item: inventarioItem,
      tareaItemId: taskItemId,
      itemId,
    };
  });
}

async function findReservaByComposite({ tareaId, tareaItemId, itemId, transaction }) {
  const where = { tarea_id: tareaId, item_id: itemId };
  if (tareaItemId) where.tarea_item_id = tareaItemId;
  return models.ReservaInventario.findOne({
    where,
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });
}

async function findReservaForUpdate(reservaId, transaction) {
  const reserva = await models.ReservaInventario.findByPk(reservaId, {
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });

  if (!reserva) throw notFound(`Reserva ${reservaId} no encontrada`);
  if (reserva.item) {
    await attachUnidadToItems(reserva.item, transaction);
  } else {
    reserva.item = await findInventarioItemForUpdate(reserva.item_id, transaction);
  }
  return reserva;
}

async function findConsumoByReservaId(reservaId, transaction) {
  if (!models.ConsumoInventario?.findOne) return null;
  return models.ConsumoInventario.findOne({
    where: { reserva_id: reservaId },
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });
}

exports.crearMovimientoInventario = async (payload = {}, options = {}) => {
  return withTransaction(options, async (transaction) => {
    const itemId = Number(payload.item_id || payload.item?.id || 0);
    if (!itemId) throw badRequest("item_id es obligatorio");

    const item = payload.item || await findInventarioItemForUpdate(itemId, transaction);
    if (payload.item && !payload.item.Unidad) {
      await attachUnidadToItems(payload.item, transaction);
    }

    const movimiento = await crearMovimientoInventarioInternal({
      transaction,
      item,
      tipoMovimiento: payload.tipo_movimiento,
      legacyType: payload.legacy_type || payload.tipo || "AJUSTE_ENTRADA",
      cantidad: payload.cantidad,
      unidadId: payload.unidad_id || item.unidad_id,
      stockAntes: payload.stock_antes,
      stockDespues: payload.stock_despues,
      origenTipo: payload.origen_tipo,
      origenId: payload.origen_id,
      usuarioId: payload.usuario_id,
      observacion: payload.observacion,
      referencia: payload.referencia,
      loteId: payload.lote_id || null,
      factor: payload.factor,
      cantidadEnBase: payload.cantidad_en_base,
    });

    return mapMovimiento(movimiento);
  });
};

exports.aplicarIngresoValorizado = async (payload = {}, options = {}) => {
  return withTransaction(options, async (transaction) => {
    const itemId = Number(payload.item_id || payload.item?.id || 0);
    const item = payload.item || await findInventarioItemForUpdate(itemId, transaction);
    if (!item) throw badRequest("item_id es obligatorio");
    if (payload.item && !payload.item.Unidad) {
      await attachUnidadToItems(payload.item, transaction);
    }

    return aplicarValorizacionIngresoInternal({
      transaction,
      item,
      tipo: payload.tipo || "ENTRADA_COMPRA",
      cantidad: payload.cantidad,
      costoUnitario: payload.costo_unitario,
      unidadId: payload.unidad_id || item.unidad_id,
      motivo: payload.motivo,
      referencia: payload.referencia,
      usuarioId: payload.usuario_id || getActorId(payload.actor),
    });
  });
};

exports.revertirIngresoValorizado = async (payload = {}, options = {}) => {
  return withTransaction(options, async (transaction) => {
    const itemId = Number(payload.item_id || payload.item?.id || 0);
    const item = payload.item || await findInventarioItemForUpdate(itemId, transaction);
    if (!item) throw badRequest("item_id es obligatorio");
    if (payload.item && !payload.item.Unidad) {
      await attachUnidadToItems(payload.item, transaction);
    }

    return revertirValorizacionIngresoInternal({
      transaction,
      item,
      tipo: payload.tipo || "AJUSTE_SALIDA",
      cantidad: payload.cantidad,
      costoUnitario: payload.costo_unitario,
      unidadId: payload.unidad_id || item.unidad_id,
      motivo: payload.motivo,
      referencia: payload.referencia,
      usuarioId: payload.usuario_id || getActorId(payload.actor),
    });
  });
};

exports.crearItem = async (currentUserOrData, maybeData) => {
  const currentUser = maybeData ? currentUserOrData : null;
  const data = maybeData || currentUserOrData || {};
  const nombre = asTrimmedText(data.nombre);
  const categoria = asTrimmedText(data.categoria || data.tipo) || "Insumo";
  const unidadId = Number(data.unidad_id);
  const stockMinimo = asNonNegativeNumber(data.stock_minimo || 0, "stock_minimo");
  const stockInicial = asNonNegativeNumber(data.stock_inicial || 0, "stock_inicial");

  if (!nombre) throw badRequest("Nombre obligatorio");
  if (!Number.isInteger(unidadId) || unidadId <= 0) throw badRequest("Unidad obligatoria");

  const created = await sequelize.transaction(async (transaction) => {
    const fabricante = asTrimmedText(data.fabricante ?? data.proveedor);
    const item = await models.InventarioItem.create({
      nombre,
      categoria,
      unidad_id: unidadId,
      stock_fisico: qtyString(0),
      stock_reservado: qtyString(0),
      stock_actual: qtyString(0),
      stock_minimo: qtyString(stockMinimo),
      activo: data.activo !== false,
      meta: {
        fabricante: categoria === "Insumo" ? fabricante : null,
      },
    }, { transaction });

    if (stockInicial > 0) {
      await moverStock({
        transaction,
        item,
        tipo: "ENTRADA",
        cantidad: stockInicial,
        unidad_id: unidadId,
        motivo: "Inventario inicial",
        referencia: {
          referencia_tipo: "INVENTARIO_ITEM",
          referencia_id: item.id,
          usuario_id: getActorId(currentUser),
        },
      });
    }

    return item;
  });

  try {
    await notif.crearParaRoles(["Propietario", "Tecnico"], {
      tipo: "Inventario",
      titulo: "Nuevo ítem de inventario",
      mensaje: `Se creó el ítem "${created.nombre}" (${created.categoria}).`,
      actor_id: getActorId(currentUser),
      referencia: { item_id: created.id },
      prioridad: "Info",
    });
  } catch (_error) {
    // Ignorar error de notificación.
  }

  return mapInventarioItem(created);
};

exports.listarItems = async ({ q, categoria, activos, page = 1, pageSize = 15, limit }) => {
  const where = {};
  if (q) where.nombre = { [Op.iLike]: `%${q}%` };
  if (categoria && categoria !== "all") where.categoria = categoria;
  if (activos === "true") where.activo = true;
  if (activos === "false") where.activo = false;

  const size = Number(limit ?? pageSize ?? 20);
  const pageNumber = Math.max(1, Number(page || 1));
  const offset = (pageNumber - 1) * size;

  const { rows, count } = await models.InventarioItem.findAndCountAll({
    where,
    distinct: true,
    include: [{ model: models.Unidad, attributes: ["id", "codigo", "nombre"] }],
    order: [["nombre", "ASC"]],
    limit: size,
    offset,
  });

  return {
    total: count,
    page: pageNumber,
    pageSize: size,
    totalPages: Math.max(1, Math.ceil(count / size)),
    data: rows.map(mapInventarioItem),
  };
};

exports.editarItem = async (id, data) => {
  const item = await models.InventarioItem.findByPk(id);
  if (!item) throw notFound();

  const patch = {};
  if ("nombre" in data) patch.nombre = data.nombre;
  if ("categoria" in data) patch.categoria = data.categoria;
  if ("tipo" in data) patch.categoria = String(data.tipo || "").toUpperCase() === "INSUMO" ? "Insumo" : "Herramienta";
  if ("unidad_id" in data) patch.unidad_id = data.unidad_id;
  if ("stock_minimo" in data) patch.stock_minimo = qtyString(asNonNegativeNumber(data.stock_minimo, "stock_minimo"));
  if ("activo" in data) patch.activo = Boolean(data.activo);
  if ("estado" in data) patch.activo = String(data.estado || "").toUpperCase() !== "INACTIVO";

  const categoriaFinal = patch.categoria || item.categoria;
  const fabricante = ("fabricante" in data ? data.fabricante : data.proveedor) ?? item.meta?.fabricante ?? null;
  patch.meta = {
    ...(item.meta || {}),
    fabricante: categoriaFinal === "Insumo" ? asTrimmedText(fabricante) : null,
  };

  await item.update(patch);
  return mapInventarioItem(item);
};

exports.ajustarStock = async (currentUser, itemId, body) => {
  const item = await models.InventarioItem.findByPk(itemId, {
    include: [{ model: models.Unidad, attributes: ["id", "codigo", "nombre"] }],
  });
  if (!item) throw notFound();

  const tipo = mapLegacyTypeFromAdjustment({
    tipo: body.tipo,
    tipo_movimiento: body.tipo_movimiento,
    cantidad: body.cantidad,
  });
  const cantidad = Math.abs(Number(body.cantidad || 0));

  return sequelize.transaction(async (transaction) => moverStock({
    transaction,
    item,
    tipo,
    cantidad,
    unidad_id: body.unidad_id || item.unidad_id,
    motivo: body.motivo || body.observacion || "Ajuste manual de inventario",
    referencia: {
      referencia_tipo: "AJUSTE_INVENTARIO",
      referencia_id: item.id,
      usuario_id: getActorId(currentUser),
    },
  }));
};

exports.listarMovimientos = async ({ item_id, desde, hasta, tipo, page = 1, pageSize = 50 }) => {
  const where = {};
  if (item_id) where.item_id = Number(item_id);
  if (tipo) {
    where[Op.or] = [{ tipo }, { tipo_movimiento: tipo }];
  }
  if (desde && hasta) where.fecha = { [Op.between]: [desde, hasta] };

  const offset = (Number(page) - 1) * Number(pageSize);
  const { rows, count } = await models.InventarioMovimiento.findAndCountAll({
    where,
    order: [["fecha", "DESC"], ["id", "DESC"]],
    limit: Number(pageSize),
    offset,
    include: [
      { model: models.InventarioItem, attributes: ["nombre"] },
      { model: models.Unidad, attributes: ["codigo"] },
    ],
  });

  return {
    total: count,
    page: Number(page),
    pageSize: Number(pageSize),
    data: rows.map(mapMovimiento),
  };
};

exports.reservarInventarioParaTarea = async (payload = {}, options = {}) => {
  const tareaId = Number(payload.tarea_id);
  const items = Array.isArray(payload.items) ? payload.items : Array.isArray(payload.items_requeridos) ? payload.items_requeridos : [];
  const actorId = getActorId(payload.actor ?? payload.actor_id);

  if (!Number.isInteger(tareaId) || tareaId <= 0) throw badRequest("tarea_id es obligatorio");
  if (!items.length) throw badRequest("items es obligatorio");

  return withTransaction(options, async (transaction) => {
    const contexts = await buildReservationContexts({ tareaId, items, transaction });
    const detalle = [];
    let totalReservado = 0;
    let totalSolicitado = 0;

    for (const context of contexts) {
      const cantidadSolicitadaEntrada = asPositiveNumber(
        context.raw?.cantidad ?? context.raw?.cantidad_solicitada ?? context.raw?.cantidad_requerida ?? context.tareaItem?.cantidad_planificada,
        `cantidad solicitada para item ${context.itemId}`
      );
      const unidadId = await resolveUnidadId({
        unidadId: context.raw?.unidad_id || context.tareaItem?.unidad_id || context.item.unidad_id,
        unidadCodigo: context.raw?.unidad,
        transaction,
      });
      const factor = await getFactorDinamico(unidadId, context.item.unidad_id);
      const cantidadSolicitadaBase = roundQty(cantidadSolicitadaEntrada * factor);
      const reservaExistente = await findReservaByComposite({
        tareaId,
        tareaItemId: context.tareaItemId,
        itemId: context.itemId,
        transaction,
      });

      const reservadoPrevio = reservaExistente
        ? roundQty(Number(reservaExistente.cantidad_reservada || 0) - Number(reservaExistente.cantidad_consumida || 0) - Number(reservaExistente.cantidad_liberada || 0))
        : 0;
      const disponibleConReservaPrevia = roundQty(getItemAvailableStock(context.item) + reservadoPrevio);
      const cantidadReservadaBase = Math.min(cantidadSolicitadaBase, disponibleConReservaPrevia);
      const deltaReservado = roundQty(cantidadReservadaBase - reservadoPrevio);
      const nuevoStockReservado = roundQty(getItemReservedStock(context.item) + deltaReservado);

      if ((getItemPhysicalStock(context.item) - nuevoStockReservado) < 0) {
        throw badRequest(`No se permite stock disponible negativo para ${context.item.nombre}`);
      }

      setReservedStock(context.item, nuevoStockReservado);
      await context.item.save({ transaction });

      let reserva = reservaExistente;
      if (!reserva && cantidadReservadaBase > 0) {
        reserva = await models.ReservaInventario.create({
          tarea_id: tareaId,
          tarea_item_id: context.tareaItemId,
          item_id: context.itemId,
          cantidad_solicitada: qtyString(cantidadSolicitadaBase),
          cantidad_reservada: qtyString(cantidadReservadaBase),
          cantidad_consumida: qtyString(0),
          cantidad_liberada: qtyString(0),
          estado: cantidadReservadaBase === cantidadSolicitadaBase ? RESERVA_ESTADOS.ACTIVA : RESERVA_ESTADOS.PARCIAL,
        }, { transaction });
      } else if (reserva) {
        reserva.cantidad_solicitada = qtyString(cantidadSolicitadaBase);
        reserva.cantidad_reservada = qtyString(cantidadReservadaBase);
        if (cantidadReservadaBase <= 0) {
          reserva.cantidad_consumida = qtyString(0);
          reserva.cantidad_liberada = qtyString(0);
          reserva.estado = RESERVA_ESTADOS.CANCELADA;
        } else {
          reserva.estado = cantidadReservadaBase === cantidadSolicitadaBase ? RESERVA_ESTADOS.ACTIVA : RESERVA_ESTADOS.PARCIAL;
        }
        await reserva.save({ transaction });
      }

      totalSolicitado += cantidadSolicitadaBase;
      totalReservado += cantidadReservadaBase;
      const cantidadReservadaEntrada = factor === 0 ? 0 : roundQty(cantidadReservadaBase / factor);

      detalle.push({
        reserva_id: reserva?.id ?? null,
        item_id: context.itemId,
        tarea_item_id: context.tareaItemId,
        cantidad_solicitada: qtyString(cantidadSolicitadaEntrada),
        cantidad_reservada: qtyString(cantidadReservadaEntrada),
        cantidad_faltante: qtyString(cantidadSolicitadaEntrada - cantidadReservadaEntrada),
        stock_fisico: qtyString(getItemPhysicalStock(context.item)),
        stock_reservado: qtyString(getItemReservedStock(context.item)),
        stock_disponible: qtyString(getItemAvailableStock(context.item)),
        estado: reserva?.estado ?? (cantidadReservadaBase > 0 ? RESERVA_ESTADOS.PARCIAL : RESERVA_ESTADOS.CANCELADA),
      });
    }

    const resultadoGlobal = totalReservado === totalSolicitado
      ? RESULTADOS_RESERVA.EXITOSA
      : totalReservado > 0
        ? RESULTADOS_RESERVA.PARCIAL
        : RESULTADOS_RESERVA.BLOQUEADA;

    return {
      tarea_id: tareaId,
      actor_id: actorId,
      resultado_global: resultadoGlobal,
      detalle,
    };
  });
};

exports.registrarConsumoObservado = async (payload = {}, options = {}) => {
  const tareaId = Number(payload.tarea_id);
  const itemId = Number(payload.item_id);
  const reservaId = Number(payload.reserva_id);
  const tareaItemId = payload.tarea_item_id ? Number(payload.tarea_item_id) : null;
  const cantidadObservada = asNonNegativeNumber(
    payload.cantidad_observada ?? payload.cantidad_registrada,
    "cantidad_observada"
  );

  if (!Number.isInteger(tareaId) || tareaId <= 0) throw badRequest("tarea_id es obligatorio");
  if (!Number.isInteger(itemId) || itemId <= 0) throw badRequest("item_id es obligatorio");
  if (!Number.isInteger(reservaId) || reservaId <= 0) throw badRequest("reserva_id es obligatorio");

  return withTransaction(options, async (transaction) => {
    const reserva = await findReservaForUpdate(reservaId, transaction);
    if (Number(reserva.tarea_id) !== tareaId) throw badRequest("La reserva no pertenece a la tarea indicada");
    if (Number(reserva.item_id) !== itemId) throw badRequest("La reserva no pertenece al item indicado");
    if (tareaItemId && Number(reserva.tarea_item_id || 0) !== tareaItemId) {
      throw badRequest("La reserva no pertenece al tarea_item indicado");
    }
    if (!isConsumable(reserva.item)) {
      throw badRequest("ConsumoInventario aplica solo a consumibles");
    }

    let consumo = await findConsumoByReservaId(reservaId, transaction);
    if (consumo?.estado === CONSUMO_ESTADOS.CONFIRMADO) {
      return {
        consumo_id: consumo.id,
        reserva_id: reserva.id,
        item_id: reserva.item_id,
        tarea_id: reserva.tarea_id,
        cantidad_registrada: qtyString(consumo.cantidad_registrada),
        cantidad_confirmada: qtyString(consumo.cantidad_confirmada),
        estado: consumo.estado,
        stock_fisico: qtyString(getItemPhysicalStock(reserva.item)),
        stock_reservado: qtyString(getItemReservedStock(reserva.item)),
        stock_disponible: qtyString(getItemAvailableStock(reserva.item)),
      };
    }

    if (!consumo) {
      consumo = await models.ConsumoInventario.create({
        tarea_id: tareaId,
        tarea_item_id: tareaItemId || reserva.tarea_item_id,
        reserva_id: reserva.id,
        item_id: itemId,
        cantidad_registrada: qtyString(cantidadObservada),
        cantidad_confirmada: qtyString(0),
        estado: CONSUMO_ESTADOS.REGISTRADO,
      }, { transaction });
    } else {
      consumo.cantidad_registrada = qtyString(cantidadObservada);
      consumo.estado = CONSUMO_ESTADOS.REGISTRADO;
      await consumo.save({ transaction });
    }

    return {
      consumo_id: consumo.id,
      reserva_id: reserva.id,
      item_id: reserva.item_id,
      tarea_id: reserva.tarea_id,
      cantidad_registrada: qtyString(consumo.cantidad_registrada),
      cantidad_confirmada: qtyString(consumo.cantidad_confirmada),
      estado: consumo.estado,
      stock_fisico: qtyString(getItemPhysicalStock(reserva.item)),
      stock_reservado: qtyString(getItemReservedStock(reserva.item)),
      stock_disponible: qtyString(getItemAvailableStock(reserva.item)),
    };
  });
};

async function loadConfirmationContext(entry, transaction) {
  const reservaId = Number(entry.reserva_id);
  if (!Number.isInteger(reservaId) || reservaId <= 0) {
    throw badRequest("reserva_id es obligatorio");
  }

  const reserva = await findReservaForUpdate(reservaId, transaction);
  if (entry.tarea_id && Number(reserva.tarea_id) !== Number(entry.tarea_id)) {
    throw badRequest(`La reserva ${reservaId} no pertenece a la tarea indicada`);
  }

  const consumo = await findConsumoByReservaId(reservaId, transaction);
  const cantidadConfirmada = asNonNegativeNumber(
    entry.cantidad_consumida_confirmada
      ?? entry.cantidad_confirmada
      ?? consumo?.cantidad_registrada
      ?? 0,
    "cantidad_consumida_confirmada"
  );

  const cantidadReservada = roundQty(reserva.cantidad_reservada || 0);
  const cantidadLiberada = roundQty(cantidadReservada - cantidadConfirmada);
  const outstandingReserved = roundQty(cantidadReservada - Number(reserva.cantidad_consumida || 0) - Number(reserva.cantidad_liberada || 0));

  return {
    entry,
    reserva,
    consumo,
    item: reserva.item,
    cantidadConfirmada,
    cantidadReservada,
    cantidadLiberada,
    outstandingReserved,
  };
}

exports.confirmarConsumoTarea = async (payload = {}, options = {}) => {
  const tareaId = Number(payload.tarea_id);
  const actorId = getActorId(payload.actor ?? payload.actor_id);
  const entries = Array.isArray(payload.confirmaciones)
    ? payload.confirmaciones
    : Array.isArray(payload.items)
      ? payload.items
      : [payload];

  if (!Number.isInteger(tareaId) || tareaId <= 0) throw badRequest("tarea_id es obligatorio");
  if (!entries.length) throw badRequest("Se requiere al menos una confirmación");

  return withTransaction(options, async (transaction) => {
    const contexts = [];
    const incidencias = [];

    for (const entry of entries) {
      const context = await loadConfirmationContext({ ...entry, tarea_id: tareaId }, transaction);
      const existingMovement = context.consumo
        ? await models.InventarioMovimiento.findOne({
            where: {
              origen_tipo: "CONSUMO_INVENTARIO",
              origen_id: context.consumo.id,
            },
            transaction,
            lock: transaction?.LOCK?.UPDATE,
          })
        : null;

      if (!isConsumable(context.item)) {
        contexts.push({ ...context, existingMovement, nonConsumable: true });
        continue;
      }

      if (context.consumo?.estado === CONSUMO_ESTADOS.CONFIRMADO) {
        if (roundQty(context.consumo.cantidad_confirmada) !== roundQty(context.cantidadConfirmada)) {
          incidencias.push({
            tipo: "DOUBLE_CONFIRMATION",
            reserva_id: context.reserva.id,
            mensaje: "El consumo ya fue confirmado con una cantidad distinta",
          });
        } else {
          contexts.push({ ...context, existingMovement, alreadyConfirmed: true });
        }
        continue;
      }

      if (context.cantidadConfirmada > context.cantidadReservada) {
        incidencias.push({
          tipo: "CONSUMO_SUPERA_RESERVA",
          reserva_id: context.reserva.id,
          mensaje: `El consumo confirmado (${qtyString(context.cantidadConfirmada)}) supera lo reservado (${qtyString(context.cantidadReservada)})`,
        });
        continue;
      }

      if (roundQty(getItemPhysicalStock(context.item) - context.cantidadConfirmada) < 0) {
        incidencias.push({
          tipo: "STOCK_FISICO_INSUFICIENTE",
          reserva_id: context.reserva.id,
          mensaje: `Stock físico insuficiente para ${context.item.nombre}`,
        });
        continue;
      }

      contexts.push({ ...context, existingMovement });
    }

    if (incidencias.length) {
      const tieneManual = incidencias.some((incidencia) => incidencia.tipo === "CONSUMO_SUPERA_RESERVA");
      return {
        resultado_global: tieneManual ? RESULTADOS_CONFIRMACION.MANUAL_REQUIRED : RESULTADOS_CONFIRMACION.ERROR,
        consumo_id: null,
        movimiento_id: null,
        cantidad_confirmada: qtyString(0),
        cantidad_liberada: qtyString(0),
        incidencias,
        detalle: [],
      };
    }

    const detalle = [];
    for (const context of contexts) {
      if (context.alreadyConfirmed) {
        detalle.push({
          reserva_id: context.reserva.id,
          consumo_id: context.consumo.id,
          movimiento_id: context.existingMovement?.id ?? null,
          cantidad_confirmada: qtyString(context.consumo.cantidad_confirmada),
          cantidad_liberada: qtyString(roundQty(context.cantidadReservada - Number(context.consumo.cantidad_confirmada || 0))),
          incidencias: [],
        });
        continue;
      }

      const stockReservadoActual = getItemReservedStock(context.item);
      const nuevoStockReservado = roundQty(stockReservadoActual - Math.max(context.outstandingReserved, 0));
      if (nuevoStockReservado < 0) {
        throw conflict(`stock_reservado inconsistente para ${context.item.nombre}`);
      }

      let movimiento = null;
      if (context.nonConsumable) {
        setReservedStock(context.item, nuevoStockReservado);
        await context.item.save({ transaction });

        context.reserva.cantidad_consumida = qtyString(0);
        context.reserva.cantidad_liberada = qtyString(context.cantidadReservada);
        context.reserva.estado = RESERVA_ESTADOS.LIBERADA;
        await context.reserva.save({ transaction });
      } else {
        const stockAntes = getItemPhysicalStock(context.item);
        const stockDespues = roundQty(stockAntes - context.cantidadConfirmada);

        setPhysicalStock(context.item, stockDespues);
        setReservedStock(context.item, nuevoStockReservado);
        await context.item.save({ transaction });

        if (!context.consumo) {
          context.consumo = await models.ConsumoInventario.create({
            tarea_id: context.reserva.tarea_id,
            tarea_item_id: context.reserva.tarea_item_id,
            reserva_id: context.reserva.id,
            item_id: context.item.id,
            cantidad_registrada: qtyString(context.cantidadConfirmada),
            cantidad_confirmada: qtyString(context.cantidadConfirmada),
            estado: CONSUMO_ESTADOS.CONFIRMADO,
          }, { transaction });
        } else {
          context.consumo.cantidad_confirmada = qtyString(context.cantidadConfirmada);
          if (roundQty(context.consumo.cantidad_registrada) === 0) {
            context.consumo.cantidad_registrada = qtyString(context.cantidadConfirmada);
          }
          context.consumo.estado = CONSUMO_ESTADOS.CONFIRMADO;
          await context.consumo.save({ transaction });
        }

        context.reserva.cantidad_consumida = qtyString(context.cantidadConfirmada);
        context.reserva.cantidad_liberada = qtyString(Math.max(context.cantidadLiberada, 0));
        context.reserva.estado = context.cantidadConfirmada > 0 ? RESERVA_ESTADOS.CONSUMIDA : RESERVA_ESTADOS.LIBERADA;
        await context.reserva.save({ transaction });

        movimiento = await crearMovimientoInventarioInternal({
          transaction,
          item: context.item,
          tipoMovimiento: "CONSUMO",
          legacyType: "SALIDA",
          cantidad: context.cantidadConfirmada,
          unidadId: context.item.unidad_id,
          factor: 1,
          cantidadEnBase: context.cantidadConfirmada,
          stockAntes,
          stockDespues,
          origenTipo: "CONSUMO_INVENTARIO",
          origenId: context.consumo.id,
          usuarioId: actorId,
          observacion: `Consumo confirmado tarea ${context.reserva.tarea_id}`,
          referencia: {
            tarea_id: context.reserva.tarea_id,
            reserva_id: context.reserva.id,
            consumo_id: context.consumo.id,
            usuario_id: actorId,
          },
        });
      }

      detalle.push({
        reserva_id: context.reserva.id,
        consumo_id: context.consumo?.id ?? null,
        movimiento_id: movimiento?.id ?? null,
        cantidad_confirmada: qtyString(context.cantidadConfirmada),
        cantidad_liberada: qtyString(Math.max(context.cantidadLiberada, 0)),
        incidencias: context.nonConsumable ? ["ITEM_NO_CONSUMIBLE"] : [],
      });
    }

    const first = detalle[0] || {};
    return {
      resultado_global: RESULTADOS_CONFIRMACION.CONFIRMADO,
      consumo_id: first.consumo_id ?? null,
      movimiento_id: first.movimiento_id ?? null,
      cantidad_confirmada: first.cantidad_confirmada ?? qtyString(0),
      cantidad_liberada: first.cantidad_liberada ?? qtyString(0),
      incidencias: [],
      detalle,
    };
  });
};

exports.cancelarReservasDeTarea = async (payload = {}, options = {}) => {
  const tareaId = Number(payload.tarea_id);
  if (!Number.isInteger(tareaId) || tareaId <= 0) throw badRequest("tarea_id es obligatorio");

  return withTransaction(options, async (transaction) => {
    const reservas = await models.ReservaInventario.findAll({
      where: {
        tarea_id: tareaId,
        estado: {
          [Op.in]: [RESERVA_ESTADOS.ACTIVA, RESERVA_ESTADOS.PARCIAL],
        },
      },
      transaction,
      lock: transaction?.LOCK?.UPDATE,
    });

    const items = await lockInventarioItemsByIds(
      [...new Set(reservas.map((reserva) => Number(reserva.item_id)).filter((id) => id > 0))],
      transaction
    );
    const itemMap = new Map(items.map((item) => [Number(item.id), item]));

    const detalle = [];
    for (const reserva of reservas) {
      reserva.item = reserva.item || itemMap.get(Number(reserva.item_id)) || null;
      if (reserva.item) {
        await attachUnidadToItems(reserva.item, transaction);
      }
      if (!reserva.item) throw notFound(`Item ${reserva.item_id} no encontrado para la reserva ${reserva.id}`);
      const pendienteLiberar = roundQty(Number(reserva.cantidad_reservada || 0) - Number(reserva.cantidad_consumida || 0) - Number(reserva.cantidad_liberada || 0));
      if (pendienteLiberar > 0) {
        const nuevoReservado = roundQty(getItemReservedStock(reserva.item) - pendienteLiberar);
        if (nuevoReservado < 0) throw conflict(`stock_reservado inconsistente para ${reserva.item.nombre}`);
        setReservedStock(reserva.item, nuevoReservado);
        await reserva.item.save({ transaction });
      }

      reserva.cantidad_liberada = qtyString(roundQty(Number(reserva.cantidad_liberada || 0) + Math.max(pendienteLiberar, 0)));
      reserva.estado = RESERVA_ESTADOS.CANCELADA;
      await reserva.save({ transaction });

      detalle.push({
        reserva_id: reserva.id,
        item_id: reserva.item_id,
        cantidad_liberada: qtyString(Math.max(pendienteLiberar, 0)),
      });
    }

    return {
      tarea_id: tareaId,
      reservas_canceladas: detalle.length,
      detalle,
    };
  });
};

exports.prestarHerramienta = async (currentUser, itemId, body) => {
  const usuarioId = Number(body?.usuario_id);
  if (!Number.isInteger(usuarioId) || usuarioId <= 0) throw badRequest("usuario_id es obligatorio");

  const [item, usuario] = await Promise.all([
    models.InventarioItem.findByPk(itemId, { include: [{ model: models.Unidad, attributes: ["id", "codigo", "nombre"] }] }),
    models.Usuario.findByPk(usuarioId, { attributes: ["id", "estado"] }),
  ]);

  if (!item) throw notFound("Ítem no encontrado");
  if (getItemDomainType(item) !== "HERRAMIENTA") throw badRequest("El ítem no es prestable");
  if (!usuario || usuario.estado !== "Activo") throw badRequest("Usuario inválido");

  const existingLoan = await models.HerramientaPrestamo.findOne({
    where: { item_id: item.id, usuario_id: usuarioId, estado: "Prestada" },
  });
  if (existingLoan) throw badRequest("Ya existe un préstamo pendiente para este usuario");

  const prestamo = await sequelize.transaction(async (transaction) => {
    const createdLoan = await models.HerramientaPrestamo.create({
      item_id: item.id,
      usuario_id: usuarioId,
      observacion: body?.observacion || null,
      fecha_estimada_devolucion: body?.fecha_estimada_devolucion || null,
    }, { transaction });

    await crearMovimientoInventarioInternal({
      transaction,
      item,
      tipoMovimiento: "ASIGNACION_HERRAMIENTA",
      legacyType: "PRESTAMO_SALIDA",
      cantidad: 1,
      unidadId: item.unidad_id,
      factor: 1,
      cantidadEnBase: 1,
      stockAntes: getItemPhysicalStock(item),
      stockDespues: getItemPhysicalStock(item),
      origenTipo: "HERRAMIENTA_PRESTAMO",
      origenId: createdLoan.id,
      usuarioId,
      observacion: "Préstamo de herramienta",
      referencia: { usuario_id: usuarioId, prestamo_id: createdLoan.id },
    });

    return createdLoan;
  });

  try {
    await notif.crear(usuarioId, {
      tipo: "Inventario",
      titulo: `Herramienta prestada: ${item.nombre}`,
      mensaje: "Recuerda devolverla al terminar.",
      referencia: { item_id: item.id, prestamo_id: prestamo.id },
      prioridad: "Info",
    });
  } catch (_error) {
    // Ignorar falla de notificación.
  }

  return prestamo.toJSON();
};

exports.devolverHerramienta = async (currentUser, itemId, body) => {
  const usuarioId = Number(body?.usuario_id);
  if (!Number.isInteger(usuarioId) || usuarioId <= 0) throw badRequest("usuario_id es obligatorio");

  const item = await models.InventarioItem.findByPk(itemId, {
    include: [{ model: models.Unidad, attributes: ["id", "codigo", "nombre"] }],
  });
  if (!item) throw notFound("Ítem no encontrado");

  const prestamo = await models.HerramientaPrestamo.findOne({
    where: { item_id: itemId, usuario_id: usuarioId, estado: "Prestada" },
  });
  if (!prestamo) throw notFound("No hay préstamo pendiente");

  await sequelize.transaction(async (transaction) => {
    prestamo.estado = body?.estado || "Devuelta";
    prestamo.fecha_devolucion = new Date();
    if (body?.observacion) prestamo.observacion = body.observacion;
    await prestamo.save({ transaction });

    if (prestamo.estado === "Dañada" || prestamo.estado === "Extraviada") {
      await moverStock({
        transaction,
        item,
        tipo: "BAJA",
        cantidad: 1,
        unidad_id: item.unidad_id,
        motivo: `Herramienta ${prestamo.estado.toLowerCase()} por usuario ${usuarioId}`,
        referencia: {
          referencia_tipo: "HERRAMIENTA_PRESTAMO",
          referencia_id: prestamo.id,
          usuario_id: usuarioId,
        },
      });
      return;
    }

    await crearMovimientoInventarioInternal({
      transaction,
      item,
      tipoMovimiento: "DEVOLUCION_HERRAMIENTA",
      legacyType: "PRESTAMO_DEVUELTA",
      cantidad: 1,
      unidadId: item.unidad_id,
      factor: 1,
      cantidadEnBase: 1,
      stockAntes: getItemPhysicalStock(item),
      stockDespues: getItemPhysicalStock(item),
      origenTipo: "HERRAMIENTA_PRESTAMO",
      origenId: prestamo.id,
      usuarioId,
      observacion: `Devolución de herramienta (${prestamo.estado})`,
      referencia: { usuario_id: usuarioId, prestamo_id: prestamo.id },
    });
  });

  return prestamo.toJSON();
};

exports.listarNoDevueltas = async () => {
  const list = await models.HerramientaPrestamo.findAll({
    where: { estado: "Prestada" },
    include: [
      { model: models.InventarioItem, attributes: ["nombre"] },
      { model: models.Usuario, attributes: ["nombres", "apellidos"] },
    ],
    order: [["fecha_salida", "ASC"]],
  });

  return list.map((prestamo) => ({
    id: prestamo.id,
    item: prestamo.InventarioItem?.nombre,
    usuario: prestamo.Usuario ? `${prestamo.Usuario.nombres} ${prestamo.Usuario.apellidos}` : prestamo.usuario_id,
    fecha_salida: prestamo.fecha_salida,
    observacion: prestamo.observacion,
  }));
};

exports.alertasStockBajo = async () => {
  const items = await models.InventarioItem.findAll({
    where: { activo: true },
    include: [{ model: models.Unidad, attributes: ["codigo"] }],
  });

  return items
    .filter((item) => getItemPhysicalStock(item) < roundQty(item.stock_minimo || 0))
    .map((item) => ({
      id: item.id,
      nombre: item.nombre,
      stock_actual: qtyString(getItemPhysicalStock(item)),
      stock_fisico: qtyString(getItemPhysicalStock(item)),
      stock_reservado: qtyString(getItemReservedStock(item)),
      stock_disponible: qtyString(getItemAvailableStock(item)),
      stock_minimo: qtyString(item.stock_minimo || 0),
      unidad: item.Unidad?.codigo,
    }));
};

exports.editarLote = async () => {
  throw deprecated("La edición de lotes está deshabilitada en el dominio simplificado de inventario.");
};

exports.buscarLote = async () => {
  throw deprecated("La búsqueda de lotes está deshabilitada en el dominio simplificado de inventario.");
};

exports._moverStock = moverStock;
exports._getFactor = getFactorDinamico;
exports._mapInventarioItem = mapInventarioItem;
exports._constants = {
  RESULTADOS_RESERVA,
  RESULTADOS_CONFIRMACION,
  RESERVA_ESTADOS,
  CONSUMO_ESTADOS,
};
exports._valuation = {
  roundCost,
  costString,
  toScaledBigInt,
  formatScaledBigInt,
  divideRoundHalfUp,
  getItemInventoryValueInt,
};
