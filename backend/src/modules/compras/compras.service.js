const { Op } = require("sequelize");
const { models, sequelize } = require("../../db");
const inventarioService = require("../inventario/inventario.service");
const notificacionesService = require("../notificaciones/notificaciones.service");
const tesoreriaService = require("../tesoreria/tesoreria.service");
const {
  assertCurrentUserCanOperateFinca,
  assertFincaScope,
  listScopedFincaIds,
} = require("../fincas/fincaScope.service");

const FORMAS_PAGO = Object.freeze(["EFECTIVO", "TRANSFERENCIA", "CREDITO"]);
const ESTADOS_COMPRA = Object.freeze({
  ACTIVA: "ACTIVA",
  ANULADA: "ANULADA",
});
const MOVIMIENTOS_SALIDA = Object.freeze(["SALIDA", "AJUSTE_SALIDA", "BAJA"]);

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

function forbidden(message = "No autorizado") {
  const error = new Error(message);
  error.status = 403;
  error.code = "FORBIDDEN";
  return error;
}

function normalizeText(value, { upper = false } = {}) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  return upper ? text.toUpperCase() : text;
}

function normalizeDate(value, fieldName = "fecha") {
  const raw = normalizeText(value);
  if (!raw) {
    throw badRequest(`${fieldName} es obligatoria`);
  }
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) {
    throw badRequest(`${fieldName} invalida`);
  }
  return date.toISOString().slice(0, 10);
}

function normalizePositiveNumber(value, fieldName) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    throw badRequest(`${fieldName} debe ser mayor a 0`);
  }
  return number;
}

function asPositiveInteger(value, fieldName) {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) {
    throw badRequest(`${fieldName} debe ser un entero positivo`);
  }
  return number;
}

function normalizeNonNegativeNumber(value, fieldName) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    throw badRequest(`${fieldName} debe ser mayor o igual a 0`);
  }
  return number;
}

function roundMoney(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

function roundQty(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 1000) / 1000;
}

function roundCost(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 10000) / 10000;
}

function moneyString(value) {
  return roundMoney(value).toFixed(2);
}

function qtyString(value) {
  return roundQty(value).toFixed(3);
}

function costString(value) {
  return roundCost(value).toFixed(4);
}

function getActorId(currentUser) {
  if (!currentUser) return null;
  if (typeof currentUser === "object") {
    return Number(currentUser.sub ?? currentUser.id ?? currentUser.usuario_id ?? 0) || null;
  }
  return Number(currentUser) || null;
}

function isActorLike(value) {
  return Boolean(
    value &&
    typeof value === "object" &&
    ("sub" in value || "id" in value || "usuario_id" in value || "role" in value)
  );
}

function getPhysicalStock(item) {
  return roundQty(item?.stock_fisico ?? item?.stock_actual ?? 0);
}

function getReservedStock(item) {
  return roundQty(item?.stock_reservado ?? 0);
}

function getAvailableStock(item) {
  return roundQty(getPhysicalStock(item) - getReservedStock(item));
}

function getAverageCost(item) {
  return roundCost(item?.costo_promedio ?? 0);
}

function isUnitUnd(unidadCodigo) {
  return String(unidadCodigo || "").trim().toUpperCase() === "UND";
}

function ensureOwnerRole(currentUser) {
  if (currentUser?.role !== "Propietario") {
    throw forbidden("Solo Propietario puede operar compras");
  }
}

function ensureCompraActivaState(payload = {}) {
  const explicitState = normalizeText(payload.estado, { upper: true });
  if (explicitState && explicitState !== ESTADOS_COMPRA.ACTIVA) {
    throw badRequest("La compra solo puede crearse en estado ACTIVA");
  }
}

function normalizeFormaPago(value) {
  const formaPago = normalizeText(value, { upper: true });
  if (!formaPago) {
    throw badRequest("forma_pago es obligatoria");
  }
  if (!FORMAS_PAGO.includes(formaPago)) {
    throw badRequest(`forma_pago invalida. Valores permitidos: ${FORMAS_PAGO.join(", ")}`);
  }
  return formaPago;
}

function buildSubtotal(cantidad, costoUnitario) {
  return roundMoney(roundQty(cantidad) * roundCost(costoUnitario));
}

function hydrateItemsWithUnidad(rowsItems = [], unidades = []) {
  const unidadMap = new Map(unidades.map((unidad) => [Number(unidad.id), unidad]));
  return rowsItems.map((item) => {
    item.Unidad = unidadMap.get(Number(item.unidad_id)) || item.Unidad || null;
    return item;
  });
}

function normalizeDetalle(detallesRaw, itemsMap = new Map()) {
  if (!Array.isArray(detallesRaw) || detallesRaw.length === 0) {
    throw badRequest("La compra debe tener al menos una linea");
  }

  const seenItems = new Set();
  return detallesRaw.map((row, index) => {
    const line = index + 1;
    const itemId = Number(row?.inventario_item_id ?? row?.item_id);
    if (!Number.isInteger(itemId) || itemId <= 0) {
      throw badRequest(`inventario_item_id es obligatorio en la fila ${line}`);
    }
    if (seenItems.has(itemId)) {
      throw badRequest("No se permite repetir items dentro de la misma compra");
    }
    seenItems.add(itemId);

    const item = itemsMap.get(itemId);
    if (!item) {
      throw badRequest(`Item de inventario no encontrado en la fila ${line}`);
    }
    if (item.activo === false) {
      throw badRequest(`El item ${item.nombre} esta inactivo y no puede comprarse`);
    }

    const cantidad = roundQty(normalizePositiveNumber(row?.cantidad, `cantidad (fila ${line})`));
    const costoUnitario = roundCost(normalizeNonNegativeNumber(row?.costo_unitario, `costo_unitario (fila ${line})`));
    const subtotal = buildSubtotal(cantidad, costoUnitario);
    const subtotalPayload = row?.subtotal;

    if (subtotalPayload != null && roundMoney(subtotalPayload) !== subtotal) {
      throw badRequest(`subtotal incoherente en la fila ${line}`);
    }
    if (item.Unidad?.codigo && isUnitUnd(item.Unidad.codigo) && !Number.isInteger(Number(row?.cantidad))) {
      throw badRequest(`cantidad (fila ${line}) debe ser entera para unidad UND`);
    }

    return {
      inventario_item_id: itemId,
      cantidad,
      costo_unitario: costoUnitario,
      subtotal,
    };
  });
}

function mapMovimientoInventario(movimiento) {
  if (!movimiento) return null;
  return {
    id: Number(movimiento.id),
    tipo_movimiento: movimiento.tipo_movimiento,
    tipo: movimiento.tipo,
    cantidad: qtyString(movimiento.cantidad),
    cantidad_en_base: qtyString(movimiento.cantidad_en_base),
    stock_antes: qtyString(movimiento.stock_antes),
    stock_despues: qtyString(movimiento.stock_despues),
    origen_tipo: movimiento.origen_tipo,
    origen_id: movimiento.origen_id != null ? Number(movimiento.origen_id) : null,
    fecha: movimiento.fecha,
    observacion: movimiento.observacion || movimiento.motivo || null,
    referencia: movimiento.referencia || {},
  };
}

function mapPagoCompra(pago) {
  if (!pago) return null;
  return {
    id: Number(pago.id),
    compra_id: Number(pago.compra_id),
    monto: moneyString(pago.monto),
    metodo_pago: pago.metodo_pago,
    cuenta_id: Number(pago.cuenta_id),
    cuenta: pago.cuenta
      ? {
          id: Number(pago.cuenta.id),
          nombre: pago.cuenta.nombre,
          tipo: pago.cuenta.tipo,
        }
      : null,
    fecha: pago.fecha,
    observaciones: pago.observaciones || null,
    created_at: pago.created_at,
    updated_at: pago.updated_at,
  };
}

function mapCompraLista(compra) {
  const total = roundMoney(compra.total);
  const saldoPendiente = roundMoney(compra.saldo_pendiente ?? 0);
  return {
    id: Number(compra.id),
    numero_factura: compra.numero_factura || null,
    finca_id: Number(compra.finca_id),
    proveedor_id: Number(compra.proveedor_id),
    finca: compra.finca
      ? {
          id: Number(compra.finca.id),
          nombre: compra.finca.nombre,
          estado: compra.finca.estado || null,
        }
      : null,
    proveedor: compra.proveedor
      ? {
          id: Number(compra.proveedor.id),
          nombre: compra.proveedor.nombre,
          ruc: compra.proveedor.ruc,
        }
      : null,
    fecha: compra.fecha,
    fecha_compra: compra.fecha,
    total: moneyString(total),
    subtotal: moneyString(compra.subtotal ?? total),
    forma_pago: compra.forma_pago,
    estado: compra.estado,
    observaciones: compra.observaciones || null,
    observacion: compra.observaciones || null,
    saldo_pendiente: moneyString(saldoPendiente),
    total_pagado: moneyString(Math.max(0, total - saldoPendiente)),
    cuenta_por_pagar_pendiente: Boolean(compra.cuenta_por_pagar_pendiente),
    creado_por: compra.creador
      ? {
          id: Number(compra.creador.id),
          nombre: `${compra.creador.nombres || ""} ${compra.creador.apellidos || ""}`.trim(),
        }
      : null,
    created_at: compra.created_at,
    updated_at: compra.updated_at,
  };
}

function mapCompraDetalle(compra, movimientosPorDetalle = new Map()) {
  return {
    ...mapCompraLista(compra),
    anulacion: compra.estado === ESTADOS_COMPRA.ANULADA
      ? {
          anulada_at: compra.anulada_at,
          motivo_anulacion: compra.motivo_anulacion || null,
          anulada_por: compra.anulador
            ? {
                id: Number(compra.anulador.id),
                nombre: `${compra.anulador.nombres || ""} ${compra.anulador.apellidos || ""}`.trim(),
              }
            : null,
        }
      : null,
    detalles: (compra.detalles || []).map((detalle) => ({
      id: Number(detalle.id),
      compra_id: Number(detalle.compra_id),
      inventario_item_id: Number(detalle.inventario_item_id),
      cantidad: qtyString(detalle.cantidad),
      costo_unitario: costString(detalle.costo_unitario),
      subtotal: moneyString(detalle.subtotal),
      item: detalle.item
        ? {
            id: Number(detalle.item.id),
            nombre: detalle.item.nombre,
            categoria: detalle.item.categoria,
            unidad: detalle.item.Unidad
              ? {
                  id: Number(detalle.item.Unidad.id),
                  codigo: detalle.item.Unidad.codigo,
                  nombre: detalle.item.Unidad.nombre,
                }
              : null,
            costo_promedio: costString(detalle.item.costo_promedio ?? 0),
            stock_fisico: qtyString(detalle.item.stock_fisico ?? 0),
            stock_reservado: qtyString(detalle.item.stock_reservado ?? 0),
            stock_disponible: qtyString(
              Number(detalle.item.stock_fisico ?? 0) - Number(detalle.item.stock_reservado ?? 0)
            ),
          }
        : null,
      movimientos_inventario: movimientosPorDetalle.get(Number(detalle.id)) || [],
    })),
    pagos: (compra.pagos || []).map(mapPagoCompra),
  };
}

async function loadMovimientosByDetalleIds(detalleIds = []) {
  if (!detalleIds.length) return new Map();

  const movimientos = await models.InventarioMovimiento.findAll({
    where: {
      [Op.or]: [
        { origen_tipo: "COMPRA_DETALLE", origen_id: detalleIds },
        { origen_tipo: "COMPRA_ANULACION_DETALLE", origen_id: detalleIds },
      ],
    },
    order: [["id", "ASC"]],
  });

  const movimientoMap = new Map();
  for (const detalleId of detalleIds) {
    movimientoMap.set(Number(detalleId), []);
  }
  for (const movimiento of movimientos) {
    const detalleId = Number(movimiento.origen_id);
    const bucket = movimientoMap.get(detalleId) || [];
    bucket.push(mapMovimientoInventario(movimiento));
    movimientoMap.set(detalleId, bucket);
  }
  return movimientoMap;
}

async function cargarCompraConDetalle(compraId, options = {}) {
  const transaction = options.transaction;
  if (transaction) {
    const compraBase = await models.Compra.findByPk(compraId, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!compraBase) return null;
  }

  const compra = await models.Compra.findByPk(compraId, {
    transaction,
    include: [
      {
        model: models.Finca,
        as: "finca",
        attributes: ["id", "nombre", "estado"],
      },
      {
        model: models.Proveedor,
        as: "proveedor",
        attributes: ["id", "nombre", "ruc", "telefono", "correo", "direccion", "activo"],
      },
      {
        model: models.Usuario,
        as: "creador",
        attributes: ["id", "nombres", "apellidos"],
      },
      {
        model: models.Usuario,
        as: "anulador",
        attributes: ["id", "nombres", "apellidos"],
        required: false,
      },
      {
        model: models.CompraDetalle,
        as: "detalles",
        include: [
          {
            model: models.InventarioItem,
            as: "item",
            attributes: [
              "id",
              "nombre",
              "categoria",
              "unidad_id",
              "costo_promedio",
              "stock_fisico",
              "stock_reservado",
            ],
            include: [{ model: models.Unidad, attributes: ["id", "codigo", "nombre"] }],
          },
        ],
      },
      {
        model: models.PagoCompra,
        as: "pagos",
        required: false,
        include: [
          {
            model: models.CuentaTesoreria,
            as: "cuenta",
            attributes: ["id", "nombre", "tipo"],
          },
        ],
      },
    ],
    order: [
      [{ model: models.CompraDetalle, as: "detalles" }, "id", "ASC"],
      [{ model: models.PagoCompra, as: "pagos" }, "id", "ASC"],
    ],
  });

  if (!compra) return null;
  const movimientosPorDetalle = await loadMovimientosByDetalleIds(
    (compra.detalles || []).map((detalle) => Number(detalle.id))
  );
  return { compra, movimientosPorDetalle };
}

async function loadLockedItems(itemIds, transaction) {
  const rowsItems = await models.InventarioItem.findAll({
    where: { id: itemIds },
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });
  const unidadIds = [...new Set(rowsItems.map((item) => Number(item.unidad_id)).filter((id) => id > 0))];
  const unidades = unidadIds.length
    ? await models.Unidad.findAll({
        where: { id: unidadIds },
        transaction,
      })
    : [];
  const hydratedItems = hydrateItemsWithUnidad(rowsItems, unidades);
  return new Map(hydratedItems.map((item) => [Number(item.id), item]));
}

async function validateProveedor(proveedorId, transaction) {
  const proveedor = await models.Proveedor.findOne({
    where: { id: proveedorId, activo: true },
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });
  if (!proveedor) {
    throw badRequest("Proveedor no encontrado o inactivo");
  }
  return proveedor;
}

async function validateNumeroFactura(numeroFactura, transaction, compraIdToExclude = null) {
  if (!numeroFactura) return;
  const existing = await models.Compra.findOne({
    where: {
      numero_factura: numeroFactura,
      ...(compraIdToExclude ? { id: { [Op.ne]: compraIdToExclude } } : {}),
    },
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });
  if (existing) {
    throw conflict("numero_factura ya existe");
  }
}

async function buildCreateContext(payload, transaction) {
  ensureCompraActivaState(payload);

  const fincaId = Number(payload.finca_id);
  if (!Number.isInteger(fincaId) || fincaId <= 0) {
    throw badRequest("finca_id es obligatorio");
  }
  const proveedorId = Number(payload.proveedor_id);
  if (!Number.isInteger(proveedorId) || proveedorId <= 0) {
    throw badRequest("proveedor_id es obligatorio");
  }

  const fecha = normalizeDate(payload.fecha ?? payload.fecha_compra, "fecha");
  const formaPago = normalizeFormaPago(payload.forma_pago);
  const observaciones = normalizeText(payload.observaciones ?? payload.observacion);
  const numeroFactura = normalizeText(payload.numero_factura, { upper: true });
  const cuentaTesoreriaId = formaPago === "CREDITO"
    ? null
    : asPositiveInteger(payload.cuenta_id, "cuenta_id");

  const detallesRaw = Array.isArray(payload.detalles) ? payload.detalles : [];
  const itemIds = [...new Set(
    detallesRaw
      .map((detalle) => Number(detalle?.inventario_item_id ?? detalle?.item_id))
      .filter((id) => Number.isInteger(id) && id > 0)
  )];

  const [_, itemsMap] = await Promise.all([
    validateProveedor(proveedorId, transaction),
    loadLockedItems(itemIds, transaction),
    validateNumeroFactura(numeroFactura, transaction),
  ]);

  const detalles = normalizeDetalle(detallesRaw, itemsMap);
  const subtotal = roundMoney(detalles.reduce((acc, detalle) => acc + detalle.subtotal, 0));
  const total = subtotal;

  if (payload.total != null && roundMoney(payload.total) !== total) {
    throw badRequest("total incoherente con el detalle");
  }

  return {
    fincaId,
    proveedorId,
    fecha,
    formaPago,
    observaciones,
    numeroFactura,
    cuentaTesoreriaId,
    detalles,
    itemsMap,
    subtotal,
    total,
  };
}

async function registrarIngresoCompra({ transaction, currentUser, compra, detalle, item }) {
  await inventarioService.aplicarIngresoValorizado({
    item,
    tipo: "ENTRADA_COMPRA",
    cantidad: detalle.cantidad,
    costo_unitario: detalle.costo_unitario,
    unidad_id: item.unidad_id,
    motivo: `Compra ${compra.id}`,
    referencia: {
      referencia_tipo: "COMPRA_DETALLE",
      referencia_id: detalle.id,
      compra_id: compra.id,
      compra_detalle_id: detalle.id,
      forma_pago: compra.forma_pago,
      usuario_id: getActorId(currentUser),
      tipo_evento: "COMPRA_ACTIVA",
    },
    usuario_id: getActorId(currentUser),
  }, { transaction });
}

async function validateAnulacionDetalle({ transaction, detalle, item }) {
  const ingresoMovimiento = await models.InventarioMovimiento.findOne({
    where: {
      origen_tipo: "COMPRA_DETALLE",
      origen_id: detalle.id,
    },
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });

  if (!ingresoMovimiento) {
    throw conflict(`No existe movimiento de inventario para el detalle ${detalle.id}`);
  }

  const availableStock = getAvailableStock(item);
  if (availableStock < roundQty(detalle.cantidad)) {
    throw conflict(
      `No se puede anular la compra porque el item ${item.nombre} no tiene stock disponible suficiente para revertir ${qtyString(detalle.cantidad)}`
    );
  }

  const laterOutbound = await models.InventarioMovimiento.findOne({
    where: {
      item_id: detalle.inventario_item_id,
      tipo: { [Op.in]: MOVIMIENTOS_SALIDA },
      [Op.or]: [
        { fecha: { [Op.gt]: ingresoMovimiento.fecha } },
        {
          fecha: ingresoMovimiento.fecha,
          id: { [Op.gt]: ingresoMovimiento.id },
        },
      ],
    },
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });

  if (laterOutbound) {
    throw conflict(
      `No se puede anular la compra del item ${item.nombre} porque existen movimientos posteriores que consumieron stock valorizado y ya no es posible restaurar exactamente el estado economico sin capas de costo`
    );
  }
}

async function registrarReversionCompra({ transaction, currentUser, compra, detalle, item, motivoAnulacion }) {
  await validateAnulacionDetalle({ transaction, detalle, item });

  await inventarioService.revertirIngresoValorizado({
    item,
    tipo: "AJUSTE_SALIDA",
    cantidad: detalle.cantidad,
    costo_unitario: detalle.costo_unitario,
    unidad_id: item.unidad_id,
    motivo: motivoAnulacion || `Anulacion compra ${compra.id}`,
    referencia: {
      referencia_tipo: "COMPRA_ANULACION_DETALLE",
      referencia_id: detalle.id,
      compra_id: compra.id,
      compra_detalle_id: detalle.id,
      usuario_id: getActorId(currentUser),
      tipo_evento: "COMPRA_ANULADA",
    },
    usuario_id: getActorId(currentUser),
  }, { transaction });
}

async function emitCompraNotification(currentUser, compra, title, message, eventType) {
  try {
    await notificacionesService.crearParaRoles(["Propietario", "Tecnico"], {
      tipo: "Inventario",
      titulo: title,
      mensaje: message,
      actor_id: getActorId(currentUser),
      referencia: {
        tipo_evento: eventType,
        compra_id: Number(compra.id),
      },
      prioridad: "Info",
      dedupe: {
        windowMs: 5 * 60 * 1000,
        includeMessage: true,
        match: {
          tipo_evento: eventType,
          compra_id: Number(compra.id),
        },
      },
    });
  } catch (_error) {
    // La operación principal no depende de notificaciones.
  }
}

exports.crearCompra = async (currentUser, payload = {}) => {
  ensureOwnerRole(currentUser);

  const compraId = await sequelize.transaction(async (transaction) => {
    const context = await buildCreateContext(payload, transaction);
    await assertCurrentUserCanOperateFinca(currentUser, context.fincaId, { transaction });

    const compra = await models.Compra.create(
      {
        numero_factura: context.numeroFactura,
        finca_id: context.fincaId,
        proveedor_id: context.proveedorId,
        fecha: context.fecha,
        forma_pago: context.formaPago,
        subtotal: moneyString(context.subtotal),
        total: moneyString(context.total),
        saldo_pendiente: moneyString(context.formaPago === "CREDITO" ? context.total : 0),
        estado: ESTADOS_COMPRA.ACTIVA,
        observaciones: context.observaciones,
        creado_por: getActorId(currentUser),
      },
      { transaction }
    );

    const detalles = await models.CompraDetalle.bulkCreate(
      context.detalles.map((detalle) => ({
        compra_id: compra.id,
        inventario_item_id: detalle.inventario_item_id,
        cantidad: qtyString(detalle.cantidad),
        costo_unitario: costString(detalle.costo_unitario),
        subtotal: moneyString(detalle.subtotal),
      })),
      { transaction, returning: true }
    );

    for (const detalle of detalles) {
      const item = context.itemsMap.get(Number(detalle.inventario_item_id));
      await registrarIngresoCompra({
        transaction,
        currentUser,
        compra,
        detalle,
        item,
      });
    }

    if (context.formaPago !== "CREDITO") {
      await tesoreriaService.registrarPagoCompra(
        currentUser,
        compra.id,
        {
          monto: context.total,
          metodo_pago: context.formaPago,
          cuenta_id: context.cuentaTesoreriaId,
          fecha: context.fecha,
          observaciones: context.observaciones || `Pago inmediato de compra #${compra.id}`,
        },
        {
          transaction,
          allowImmediatePurchaseSettlement: true,
        }
      );
    }

    return Number(compra.id);
  });

  const loaded = await cargarCompraConDetalle(compraId);
  if (!loaded?.compra) {
    throw notFound("Compra no encontrada despues del registro");
  }

  await emitCompraNotification(
    currentUser,
    loaded.compra,
    "Compra registrada",
    `Se registro la compra ${loaded.compra.id} por $${moneyString(loaded.compra.total)}.`,
    "COMPRA_ACTIVA"
  );

  return mapCompraDetalle(loaded.compra, loaded.movimientosPorDetalle);
};

exports.obtenerCompraPorId = async (currentUserOrId, maybeId) => {
  const currentUser = isActorLike(currentUserOrId) ? currentUserOrId : null;
  const compraId = Number(currentUser ? maybeId : currentUserOrId);
  if (!Number.isInteger(compraId) || compraId <= 0) {
    throw badRequest("ID de compra invalido");
  }

  const loaded = await cargarCompraConDetalle(compraId);
  if (!loaded?.compra) {
    throw notFound("Compra no encontrada");
  }
  if (currentUser) {
    await assertFincaScope(currentUser, loaded.compra.finca_id);
  }

  return mapCompraDetalle(loaded.compra, loaded.movimientosPorDetalle);
};

exports.obtenerCompra = exports.obtenerCompraPorId;

exports.listarCompras = async (currentUserOrQuery = {}, maybeQuery) => {
  const currentUser = isActorLike(currentUserOrQuery) ? currentUserOrQuery : null;
  const query = currentUser ? (maybeQuery || {}) : (currentUserOrQuery || {});
  const where = {};
  const q = normalizeText(query.q);

  if (q) {
    where[Op.or] = [
      { numero_factura: { [Op.iLike]: `%${q}%` } },
      { "$proveedor.nombre$": { [Op.iLike]: `%${q}%` } },
      { "$proveedor.ruc$": { [Op.iLike]: `%${q}%` } },
    ];
  }

  if (query.proveedor_id ?? query.proveedor) {
    const proveedorId = Number(query.proveedor_id ?? query.proveedor);
    if (!Number.isInteger(proveedorId) || proveedorId <= 0) {
      throw badRequest("proveedor_id invalido");
    }
    where.proveedor_id = proveedorId;
  }
  if (query.finca_id) {
    where.finca_id = asPositiveInteger(query.finca_id, "finca_id");
  }

  if (query.estado) {
    const estado = normalizeText(query.estado, { upper: true });
    if (!Object.values(ESTADOS_COMPRA).includes(estado)) {
      throw badRequest("estado invalido");
    }
    where.estado = estado;
  }

  if (query.forma_pago) {
    where.forma_pago = normalizeFormaPago(query.forma_pago);
  }

  const fecha = normalizeText(query.fecha);
  const desde = normalizeText(query.desde);
  const hasta = normalizeText(query.hasta);
  if (fecha) {
    where.fecha = normalizeDate(fecha, "fecha");
  } else if (desde && hasta) {
    where.fecha = { [Op.between]: [normalizeDate(desde, "desde"), normalizeDate(hasta, "hasta")] };
  } else if (desde) {
    where.fecha = { [Op.gte]: normalizeDate(desde, "desde") };
  } else if (hasta) {
    where.fecha = { [Op.lte]: normalizeDate(hasta, "hasta") };
  }

  const pageRaw = Number(query.page ?? 1);
  const pageSizeRaw = Number(query.pageSize ?? query.limit ?? 20);
  const page = Number.isFinite(pageRaw) && pageRaw > 0 ? Math.trunc(pageRaw) : 1;
  const pageSize = Number.isFinite(pageSizeRaw) && pageSizeRaw > 0 ? Math.min(100, Math.trunc(pageSizeRaw)) : 20;
  const offset = (page - 1) * pageSize;

  if (currentUser) {
    const scopedFincaIds = await listScopedFincaIds(currentUser);
    if (!scopedFincaIds.length) {
      return { total: 0, page, pageSize, totalPages: 1, data: [] };
    }
    if (where.finca_id && !scopedFincaIds.includes(Number(where.finca_id))) {
      throw forbidden("No tienes acceso a la finca filtrada");
    }
    where.finca_id = where.finca_id || { [Op.in]: scopedFincaIds };
  }

  const { rows, count } = await models.Compra.findAndCountAll({
    where,
    include: [
      {
        model: models.Finca,
        as: "finca",
        attributes: ["id", "nombre", "estado"],
      },
      {
        model: models.Proveedor,
        as: "proveedor",
        attributes: ["id", "nombre", "ruc"],
      },
      {
        model: models.Usuario,
        as: "creador",
        attributes: ["id", "nombres", "apellidos"],
      },
    ],
    order: [["fecha", "DESC"], ["id", "DESC"]],
    limit: pageSize,
    offset,
    distinct: true,
  });

  return {
    total: count,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(count / pageSize)),
    data: rows.map(mapCompraLista),
  };
};

exports.anularCompra = async (currentUser, id, payload = {}) => {
  ensureOwnerRole(currentUser);

  const compraId = Number(id);
  if (!Number.isInteger(compraId) || compraId <= 0) {
    throw badRequest("ID de compra invalido");
  }

  const motivoAnulacion = normalizeText(payload.motivo_anulacion ?? payload.motivo ?? payload.observaciones ?? payload.observacion);

  await sequelize.transaction(async (transaction) => {
    const loaded = await cargarCompraConDetalle(compraId, { transaction });
    if (!loaded?.compra) {
      throw notFound("Compra no encontrada");
    }
    await assertFincaScope(currentUser, loaded.compra.finca_id, { transaction });

    const compra = loaded.compra;
    if (compra.estado === ESTADOS_COMPRA.ANULADA) {
      throw conflict("La compra ya esta anulada");
    }

    const pagoRegistrado = await models.PagoCompra.findOne({
      where: { compra_id: compra.id },
      transaction,
      lock: transaction.LOCK.UPDATE,
      order: [["id", "DESC"]],
    });
    if (pagoRegistrado) {
      throw conflict("No se puede anular la compra porque tiene pagos registrados en Tesorería");
    }

    const itemIds = [...new Set((compra.detalles || []).map((detalle) => Number(detalle.inventario_item_id)))];
    const itemsMap = await loadLockedItems(itemIds, transaction);

    for (const detalle of compra.detalles || []) {
      const item = itemsMap.get(Number(detalle.inventario_item_id));
      if (!item) {
        throw conflict(`No se encontro el item ${detalle.inventario_item_id} para anular la compra`);
      }

      await registrarReversionCompra({
        transaction,
        currentUser,
        compra,
        detalle,
        item,
        motivoAnulacion,
      });
    }

    compra.estado = ESTADOS_COMPRA.ANULADA;
    compra.saldo_pendiente = moneyString(0);
    compra.anulada_por = getActorId(currentUser);
    compra.anulada_at = new Date();
    compra.motivo_anulacion = motivoAnulacion;
    await compra.save({ transaction });
  });

  const loaded = await cargarCompraConDetalle(compraId);
  if (!loaded?.compra) {
    throw notFound("Compra no encontrada despues de anular");
  }

  await emitCompraNotification(
    currentUser,
    loaded.compra,
    "Compra anulada",
    `Se anulo la compra ${loaded.compra.id}.`,
    "COMPRA_ANULADA"
  );

  return mapCompraDetalle(loaded.compra, loaded.movimientosPorDetalle);
};

exports._private = {
  FORMAS_PAGO,
  ESTADOS_COMPRA,
  MOVIMIENTOS_SALIDA,
  normalizeDetalle,
  getPhysicalStock,
  getReservedStock,
  getAvailableStock,
  getAverageCost,
};
