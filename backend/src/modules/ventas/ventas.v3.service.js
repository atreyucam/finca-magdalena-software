const { Op } = require("sequelize");
const { models, sequelize } = require("../../db");
const notificacionesService = require("../notificaciones/notificaciones.service");
const produccionService = require("../produccion/produccion.service");
const {
  assertCurrentUserCanOperateFinca,
  assertCurrentUserCanOperateLote,
  assertFincaScope,
  listScopedFincaIds,
} = require("../fincas/fincaScope.service");

const TIPOS_VENTA = Object.freeze({
  EXPORTACION: "EXPORTACION",
  NACIONAL: "NACIONAL",
});

const ESTADOS_VENTA = Object.freeze({
  BORRADOR: "BORRADOR",
  ENTREGADA: "ENTREGADA",
  LIQUIDADA: "LIQUIDADA",
  CON_AJUSTES: "CON_AJUSTES",
  FACTURADA: "FACTURADA",
  CERRADA: "CERRADA",
  ANULADA: "ANULADA",
});

const FORMAS_PAGO = new Set(["EFECTIVO", "TRANSFERENCIA", "CREDITO"]);

const CLASIFICACIONES_LIQUIDACION = Object.freeze({
  [TIPOS_VENTA.EXPORTACION]: ["GRANDE", "PEQUENA"],
  [TIPOS_VENTA.NACIONAL]: ["PRIMERA", "SEGUNDA", "TERCERA", "CUARTA", "QUINTA"],
});

const DESTINOS_DEVOLUCION = Object.freeze({
  [TIPOS_VENTA.EXPORTACION]: "NACIONAL",
  [TIPOS_VENTA.NACIONAL]: "RECHAZO",
});

function readConfiguredPositiveNumber(envName, fallback) {
  const parsed = Number(process.env[envName]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const LIQUIDACION_CONSISTENCY_CONFIG = Object.freeze({
  [TIPOS_VENTA.EXPORTACION]: Object.freeze({
    min_kg_por_gaveta: readConfiguredPositiveNumber(
      "VENTAS_V3_EXPORTACION_MIN_KG_POR_GAVETA",
      0.25
    ),
    max_kg_por_gaveta: readConfiguredPositiveNumber(
      "VENTAS_V3_EXPORTACION_MAX_KG_POR_GAVETA",
      12
    ),
  }),
  [TIPOS_VENTA.NACIONAL]: Object.freeze({
    min_kg_por_gaveta: readConfiguredPositiveNumber(
      "VENTAS_V3_NACIONAL_MIN_KG_POR_GAVETA",
      0.25
    ),
    max_kg_por_gaveta: readConfiguredPositiveNumber(
      "VENTAS_V3_NACIONAL_MAX_KG_POR_GAVETA",
      15
    ),
  }),
});

function badRequest(message = "Solicitud invalida") {
  const error = new Error(message);
  error.status = 400;
  error.code = "BAD_REQUEST";
  return error;
}

function forbidden(message = "Prohibido") {
  const error = new Error(message);
  error.status = 403;
  error.code = "FORBIDDEN";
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

function normalizeText(value, { upper = false } = {}) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  return upper ? text.toUpperCase() : text;
}

function normalizeForCompare(value) {
  return String(value ?? "")
    .trim()
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function asPositiveInteger(value, fieldName) {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) {
    throw badRequest(`${fieldName} debe ser un entero positivo`);
  }
  return number;
}

function asPositiveNumber(value, fieldName) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    throw badRequest(`${fieldName} debe ser mayor a 0`);
  }
  return number;
}

function asNonNegativeNumber(value, fieldName) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    throw badRequest(`${fieldName} debe ser mayor o igual a 0`);
  }
  return number;
}

function toMoney(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

function toWeight(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 1000) / 1000;
}

function toQty(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

function moneyString(value) {
  return toMoney(value).toFixed(2);
}

function qtyString(value) {
  return toQty(value).toFixed(2);
}

function weightString(value) {
  return toWeight(value).toFixed(3);
}

function normalizeDate(value, { fieldName = "fecha", fallbackToday = false } = {}) {
  if (value === undefined || value === null || value === "") {
    if (!fallbackToday) return null;
    return new Date().toISOString().slice(0, 10);
  }

  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) {
    throw badRequest(`${fieldName} invalida`);
  }
  return date.toISOString().slice(0, 10);
}

function normalizeTipoVenta(value) {
  const tipo = normalizeText(value, { upper: true });
  if (!tipo || !Object.values(TIPOS_VENTA).includes(tipo)) {
    throw badRequest("tipo debe ser EXPORTACION o NACIONAL");
  }
  return tipo;
}

function normalizeFormaPago(value) {
  const formaPago = normalizeText(value, { upper: true });
  if (!formaPago || !FORMAS_PAGO.has(formaPago)) {
    throw badRequest("forma_pago invalida");
  }
  return formaPago;
}

function normalizeClasificacionLiquidacion(tipoVenta, value, idx) {
  const clasificacion = normalizeForCompare(value);
  const normalized = clasificacion === "PEQUEÑA" ? "PEQUENA" : clasificacion;
  const permitidas = CLASIFICACIONES_LIQUIDACION[tipoVenta] || [];
  if (!permitidas.includes(normalized)) {
    throw badRequest(`clasificacion invalida en fila ${idx + 1} para ${tipoVenta}`);
  }
  return normalized;
}

function normalizeEntregaDetalles(detallesRaw) {
  if (!Array.isArray(detallesRaw) || detallesRaw.length === 0) {
    throw badRequest("La entrega debe incluir al menos un detalle");
  }

  const detalles = detallesRaw.map((row, idx) => ({
    produccion_detalle_origen_id: asPositiveInteger(
      row?.produccion_detalle_origen_id,
      `produccion_detalle_origen_id (fila ${idx + 1})`
    ),
    lote_id: asPositiveInteger(row?.lote_id, `lote_id (fila ${idx + 1})`),
    cantidad_gavetas: toQty(asPositiveNumber(row?.cantidad_gavetas, `cantidad_gavetas (fila ${idx + 1})`)),
  }));

  const unique = new Set(detalles.map((row) => row.produccion_detalle_origen_id));
  if (unique.size !== detalles.length) {
    throw badRequest("No se permite repetir produccion_detalle_origen_id en una misma entrega");
  }

  return detalles;
}

function normalizeLiquidacionDetalles(tipoVenta, detallesRaw) {
  if (!Array.isArray(detallesRaw) || detallesRaw.length === 0) {
    throw badRequest("La liquidacion debe incluir filas");
  }

  const detalles = detallesRaw.map((row, idx) => {
    const clasificacion = normalizeClasificacionLiquidacion(tipoVenta, row?.clasificacion ?? row?.clase, idx);
    const kilos = toWeight(asPositiveNumber(row?.kilos ?? row?.peso_kg, `kilos (fila ${idx + 1})`));
    const precioUnitario = asNonNegativeNumber(
      row?.precio_unitario,
      `precio_unitario (fila ${idx + 1})`
    );
    const totalCalculado = toMoney(kilos * precioUnitario);
    const totalInformado = row?.total == null
      ? totalCalculado
      : toMoney(asNonNegativeNumber(row.total, `total (fila ${idx + 1})`));

    if (Math.abs(totalInformado - totalCalculado) > 0.01) {
      throw badRequest(`total incoherente en fila ${idx + 1}`);
    }

    return {
      clasificacion,
      kilos,
      precio_unitario: precioUnitario,
      total: totalCalculado,
    };
  });

  const unique = new Set(detalles.map((row) => row.clasificacion));
  if (unique.size !== detalles.length) {
    throw badRequest("No se permite repetir clasificaciones en la liquidacion");
  }

  return detalles;
}

function normalizeDevolucionDetalles(tipoVenta, detallesRaw) {
  if (!Array.isArray(detallesRaw) || detallesRaw.length === 0) {
    throw badRequest("La devolucion debe incluir al menos un detalle");
  }

  const detalles = detallesRaw.map((row, idx) => {
    const clasificacionOrigen = normalizeTipoVenta(row?.clasificacion_origen || tipoVenta);
    const clasificacionDestino = normalizeText(row?.clasificacion_destino, { upper: true });
    const destinoEsperado = DESTINOS_DEVOLUCION[clasificacionOrigen];

    if (!clasificacionDestino) {
      throw badRequest(`clasificacion_destino es obligatoria en fila ${idx + 1}`);
    }
    if (clasificacionOrigen !== tipoVenta) {
      throw badRequest(`clasificacion_origen invalida en fila ${idx + 1}`);
    }
    if (clasificacionDestino !== destinoEsperado) {
      throw badRequest(
        `Ruta de devolucion invalida en fila ${idx + 1}. Solo se permite ${clasificacionOrigen} -> ${destinoEsperado}`
      );
    }

    return {
      entrega_detalle_id: row?.entrega_detalle_id == null
        ? null
        : asPositiveInteger(row?.entrega_detalle_id, `entrega_detalle_id (fila ${idx + 1})`),
      produccion_detalle_origen_id: asPositiveInteger(
        row?.produccion_detalle_origen_id,
        `produccion_detalle_origen_id (fila ${idx + 1})`
      ),
      clasificacion_origen: clasificacionOrigen,
      clasificacion_destino: clasificacionDestino,
      cantidad_gavetas: toQty(asPositiveNumber(row?.cantidad_gavetas, `cantidad_gavetas (fila ${idx + 1})`)),
    };
  });

  const unique = new Set(
    detalles.map(
      (row) => `${row.produccion_detalle_origen_id}:${row.clasificacion_origen}:${row.clasificacion_destino}`
    )
  );
  if (unique.size !== detalles.length) {
    throw badRequest("No se permite repetir el mismo origen y destino en una misma devolucion");
  }

  return detalles;
}

function sumRows(rows, field) {
  return rows.reduce((acc, row) => acc + Number(row?.[field] || 0), 0);
}

function getEntregaLoteIds(venta) {
  if (venta?.entrega?.detalles?.length) {
    return [...new Set(venta.entrega.detalles.map((row) => Number(row.lote_id)).filter(Boolean))];
  }
  if (venta?.lote_id) {
    return [Number(venta.lote_id)];
  }
  return [];
}

function assertVentaState(venta, expectedStates, message) {
  if (!expectedStates.includes(String(venta?.estado || ""))) {
    throw conflict(message);
  }
}

function assertPuedeCrearOEntregar(currentUser) {
  if (!["Propietario", "Tecnico"].includes(currentUser?.role)) {
    throw forbidden("Solo Propietario o Tecnico puede operar borradores y entregas");
  }
}

function assertPuedeLiquidarOFacturar(currentUser) {
  if (currentUser?.role !== "Propietario") {
    throw forbidden("Solo Propietario puede liquidar, facturar, cerrar o anular ventas");
  }
}

function assertPuedeRegistrarDevolucion(currentUser) {
  if (!["Propietario", "Tecnico"].includes(currentUser?.role)) {
    throw forbidden("Solo Propietario o Tecnico puede registrar devoluciones");
  }
}

function isActorLike(value) {
  return Boolean(
    value &&
    typeof value === "object" &&
    ("sub" in value || "id" in value || "usuario_id" in value || "role" in value)
  );
}

function mapUsuario(usuario) {
  if (!usuario) return null;
  return {
    id: Number(usuario.id),
    nombre: `${usuario.nombres || ""} ${usuario.apellidos || ""}`.trim() || null,
  };
}

function mapEntregaDetalle(detalle) {
  if (!detalle) return null;
  return {
    id: Number(detalle.id),
    produccion_detalle_origen_id: Number(detalle.produccion_detalle_origen_id),
    lote_id: Number(detalle.lote_id),
    cantidad_gavetas: toQty(detalle.cantidad_gavetas),
    lote: detalle.lote
      ? {
          id: Number(detalle.lote.id),
          nombre: detalle.lote.nombre,
          finca: detalle.lote.finca
            ? {
                id: Number(detalle.lote.finca.id),
                nombre: detalle.lote.finca.nombre,
              }
            : null,
        }
      : null,
  };
}

function mapLiquidacionDetalle(detalle) {
  if (!detalle) return null;
  return {
    id: Number(detalle.id),
    clasificacion: detalle.clasificacion,
    kilos: toWeight(detalle.kilos),
    precio_unitario: toMoney(detalle.precio_unitario),
    total: toMoney(detalle.total),
  };
}

function mapLiquidacionConsistency(liquidacion) {
  if (!liquidacion) return null;

  const payload = liquidacion.consistencia_alerta_payload || null;
  return {
    alerta: Boolean(liquidacion.consistencia_alerta),
    mensaje: liquidacion.consistencia_alerta_mensaje || null,
    payload,
  };
}

function mapFacturaDetalle(factura) {
  if (!factura) return null;
  return {
    id: Number(factura.id),
    total: toMoney(factura.total),
    total_snapshot: toMoney(factura.total_snapshot ?? factura.total),
    forma_pago: factura.forma_pago,
    fecha: factura.fecha,
    observaciones: factura.observaciones || null,
    detalle_snapshot: factura.detalle_snapshot_json || [],
  };
}

function mapCobroDetalle(cobro) {
  if (!cobro) return null;
  return {
    id: Number(cobro.id),
    monto: toMoney(cobro.monto),
    metodo_pago: cobro.metodo_pago,
    cuenta_id: Number(cobro.cuenta_id),
    fecha: cobro.fecha,
    observaciones: cobro.observaciones || null,
  };
}

function mapDevolucionDetalle(detalle) {
  if (!detalle) return null;
  return {
    id: Number(detalle.id),
    entrega_detalle_id: Number(detalle.entrega_detalle_id),
    produccion_detalle_origen_id: Number(detalle.produccion_detalle_origen_id),
    clasificacion_origen: detalle.clasificacion_origen,
    clasificacion_destino: detalle.clasificacion_destino,
    cantidad_gavetas: toQty(detalle.cantidad_gavetas),
    trazabilidad_origen: detalle.entregaDetalle
      ? {
          entrega_id: Number(
            detalle.entregaDetalle.entrega?.id || detalle.entregaDetalle.entrega_id || 0
          ),
          entrega_detalle_id: Number(detalle.entregaDetalle.id),
          lote_id: Number(detalle.entregaDetalle.lote_id),
          produccion_detalle_origen_id: Number(
            detalle.produccion_detalle_origen_id || detalle.entregaDetalle.produccion_detalle_origen_id
          ),
        }
      : null,
  };
}

function mapVentaDetalle(venta) {
  const entregaDetalles = (venta?.entrega?.detalles || []).map(mapEntregaDetalle).filter(Boolean);
  const liquidacionDetalles = (venta?.liquidacion?.detalles || []).map(mapLiquidacionDetalle).filter(Boolean);
  const cobros = (venta?.cobros || []).map(mapCobroDetalle).filter(Boolean);
  const devoluciones = (venta?.devoluciones || []).map((devolucion) => ({
    id: Number(devolucion.id),
    fecha: devolucion.fecha,
    motivo: devolucion.motivo || null,
    observaciones: devolucion.observaciones || null,
    detalles: (devolucion.detalles || []).map(mapDevolucionDetalle).filter(Boolean),
  }));

  const totalEntregado = sumRows(entregaDetalles, "cantidad_gavetas");
  const totalDevuelto = sumRows(
    devoluciones.flatMap((devolucion) => devolucion.detalles || []),
    "cantidad_gavetas"
  );
  const totalLiquidado = sumRows(liquidacionDetalles, "total");
  const kilosLiquidados = sumRows(liquidacionDetalles, "kilos");
  const totalCobrado = sumRows(cobros, "monto");
  const totalFacturado = venta.factura ? toMoney(venta.factura.total_snapshot ?? venta.factura.total) : null;
  const saldoPendienteCobro = totalFacturado == null
    ? null
    : toMoney(Math.max(totalFacturado - totalCobrado, 0));
  const ultimoCobro = cobros.length ? cobros[cobros.length - 1] : null;
  const lotes = getEntregaLoteIds(venta);
  const consistenciaLiquidacion = mapLiquidacionConsistency(venta.liquidacion);
  const alertas = consistenciaLiquidacion?.alerta
    ? [
        {
          codigo: "ENTREGA_LIQUIDACION_FUERA_DE_RANGO",
          nivel: "WARNING",
          mensaje: consistenciaLiquidacion.mensaje,
          payload: consistenciaLiquidacion.payload,
        },
      ]
    : [];

  return {
    id: Number(venta.id),
    numero_venta: venta.numero_factura,
    numero_factura: venta.numero_factura,
    cliente_id: Number(venta.cliente_id),
    finca_id: Number(venta.finca_id),
    tipo: venta.tipo_venta,
    tipo_venta: venta.tipo_venta,
    estado: venta.estado,
    fecha_entrega: venta.fecha_entrega || null,
    fecha_liquidacion: venta.fecha_liquidacion || null,
    fecha_facturacion: venta.fecha_facturacion || null,
    fecha_pago: venta.fecha_pago || ultimoCobro?.fecha || null,
    observaciones: venta.observacion || null,
    observacion: venta.observacion || null,
    cliente: venta.cliente
      ? {
          id: Number(venta.cliente.id),
          nombre: venta.cliente.nombre,
          identificacion: venta.cliente.identificacion,
        }
      : null,
    finca: venta.finca
      ? {
          id: Number(venta.finca.id),
          nombre: venta.finca.nombre,
          estado: venta.finca.estado || null,
        }
      : null,
    resumen: {
      es_multi_lote: lotes.length > 1,
      lotes_count: lotes.length,
      cantidad_gavetas_entregadas: toQty(totalEntregado),
      cantidad_gavetas_devueltas: toQty(totalDevuelto),
      kilos_liquidados: toWeight(kilosLiquidados),
      total_liquidado: toMoney(totalLiquidado),
      total_facturado: totalFacturado,
      total_cobrado: toMoney(totalCobrado),
      saldo_pendiente_cobro: saldoPendienteCobro,
      cantidad_cobros: cobros.length,
      alertas_count: alertas.length,
    },
    alertas,
    entrega: venta.entrega
      ? {
          id: Number(venta.entrega.id),
          fecha: venta.entrega.fecha,
          observaciones: venta.entrega.observaciones || null,
          detalles: entregaDetalles,
        }
      : null,
    liquidacion: venta.liquidacion
      ? {
          id: Number(venta.liquidacion.id),
          numero_recibo: venta.liquidacion.numero_recibo,
          tipo: venta.liquidacion.tipo,
          fecha: venta.liquidacion.fecha,
          observaciones: venta.liquidacion.observaciones || null,
          total: toMoney(totalLiquidado),
          detalles: liquidacionDetalles,
          consistencia_entrega_liquidacion: consistenciaLiquidacion,
        }
      : null,
    factura: mapFacturaDetalle(venta.factura),
    cobros,
    total_cobrado: toMoney(totalCobrado),
    saldo_pendiente_cobro: saldoPendienteCobro,
    devoluciones,
    creado_por: mapUsuario(venta.creador),
    liquidado_por: mapUsuario(venta.liquidador),
    pagado_por: mapUsuario(venta.pagador),
    created_at: venta.created_at,
    updated_at: venta.updated_at,
  };
}

function mapVentaLista(venta) {
  const data = mapVentaDetalle(venta);
  return {
    id: data.id,
    numero_venta: data.numero_venta,
    numero_factura: data.numero_factura,
    cliente: data.cliente,
    tipo: data.tipo,
    tipo_venta: data.tipo_venta,
    estado: data.estado,
    fecha_entrega: data.fecha_entrega,
    fecha_liquidacion: data.fecha_liquidacion,
    fecha_facturacion: data.fecha_facturacion,
    fecha_pago: data.fecha_pago,
    total_cobrado: data.total_cobrado,
    saldo_pendiente_cobro: data.saldo_pendiente_cobro,
    resumen: data.resumen,
    entrega: data.entrega
      ? {
          id: data.entrega.id,
          fecha: data.entrega.fecha,
          detalles: data.entrega.detalles,
        }
      : null,
    liquidacion: data.liquidacion
      ? {
          id: data.liquidacion.id,
          numero_recibo: data.liquidacion.numero_recibo,
          total: data.liquidacion.total,
        }
      : null,
    factura: data.factura,
    created_at: data.created_at,
    updated_at: data.updated_at,
  };
}

async function cargarVenta(ventaId, options = {}) {
  return models.Venta.findByPk(ventaId, {
    include: [
      {
        model: models.Cliente,
        as: "cliente",
        attributes: ["id", "nombre", "identificacion", "activo"],
      },
      {
        model: models.Finca,
        as: "finca",
        attributes: ["id", "nombre", "estado"],
      },
      {
        model: models.Lote,
        as: "lote",
        attributes: ["id", "nombre"],
        required: false,
        include: [{ model: models.Finca, as: "finca", attributes: ["id", "nombre"] }],
      },
      {
        model: models.EntregaVenta,
        as: "entrega",
        required: false,
        include: [
          {
            model: models.EntregaDetalle,
            as: "detalles",
            required: false,
            include: [
              {
                model: models.Lote,
                as: "lote",
                attributes: ["id", "nombre"],
                include: [{ model: models.Finca, as: "finca", attributes: ["id", "nombre"] }],
              },
            ],
          },
        ],
      },
      {
        model: models.LiquidacionCliente,
        as: "liquidacion",
        required: false,
        include: [{ model: models.LiquidacionDetalle, as: "detalles", required: false }],
      },
      {
        model: models.FacturaVenta,
        as: "factura",
        required: false,
      },
      {
        model: models.CobroVenta,
        as: "cobros",
        required: false,
      },
      {
        model: models.DevolucionVenta,
        as: "devoluciones",
        required: false,
        include: [
          {
            model: models.DevolucionDetalle,
            as: "detalles",
            required: false,
            include: [
              {
                model: models.EntregaDetalle,
                as: "entregaDetalle",
                required: false,
                include: [{ model: models.EntregaVenta, as: "entrega", attributes: ["id", "fecha", "venta_id"] }],
              },
            ],
          },
        ],
      },
      {
        model: models.Usuario,
        as: "creador",
        attributes: ["id", "nombres", "apellidos"],
      },
      {
        model: models.Usuario,
        as: "liquidador",
        attributes: ["id", "nombres", "apellidos"],
      },
      {
        model: models.Usuario,
        as: "pagador",
        attributes: ["id", "nombres", "apellidos"],
      },
    ],
    order: [
      [{ model: models.EntregaVenta, as: "entrega" }, { model: models.EntregaDetalle, as: "detalles" }, "id", "ASC"],
      [{ model: models.LiquidacionCliente, as: "liquidacion" }, { model: models.LiquidacionDetalle, as: "detalles" }, "id", "ASC"],
      [{ model: models.CobroVenta, as: "cobros" }, "id", "ASC"],
      [{ model: models.DevolucionVenta, as: "devoluciones" }, "id", "ASC"],
      [{ model: models.DevolucionVenta, as: "devoluciones" }, { model: models.DevolucionDetalle, as: "detalles" }, "id", "ASC"],
    ],
    transaction: options.transaction,
  });
}

async function cargarVentaBloqueada(ventaId, transaction) {
  const venta = await models.Venta.findByPk(ventaId, {
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (!venta) throw notFound("Venta no encontrada");
  return venta;
}

async function generarNumeroVenta(options = {}) {
  const lastVenta = await models.Venta.findOne({
    attributes: ["numero_factura"],
    order: [["id", "DESC"]],
    transaction: options.transaction,
  });

  const lastNumber = Number(String(lastVenta?.numero_factura || "").replace(/\D/g, "")) || 0;
  return `VTA-${String(lastNumber + 1).padStart(6, "0")}`;
}

async function emitirEventoVenta(currentUser, venta, evento) {
  if (!venta?.id) return;

  const configPorEvento = {
    VENTA_BORRADOR: { titulo: "Venta en borrador", mensaje: `Se creo el borrador ${venta.numero_factura}.` },
    VENTA_ENTREGADA: { titulo: "Venta entregada", mensaje: `Se registro la entrega de ${venta.numero_factura}.` },
    VENTA_LIQUIDADA: { titulo: "Venta liquidada", mensaje: `Se liquido la venta ${venta.numero_factura}.` },
    VENTA_FACTURADA: { titulo: "Venta facturada", mensaje: `Se facturo la venta ${venta.numero_factura}.` },
    VENTA_DEVUELTA: { titulo: "Venta con ajustes", mensaje: `Se registro una devolucion para ${venta.numero_factura}.` },
    VENTA_CERRADA: { titulo: "Venta cerrada", mensaje: `Se cerro la venta ${venta.numero_factura}.` },
    VENTA_ANULADA: { titulo: "Venta anulada", mensaje: `Se anulo la venta ${venta.numero_factura}.` },
  };

  const configEvento = configPorEvento[evento];
  if (!configEvento) return;

  try {
    await notificacionesService.crearParaRoles(["Propietario", "Tecnico"], {
      tipo: "General",
      titulo: configEvento.titulo,
      mensaje: configEvento.mensaje,
      actor_id: currentUser?.sub,
      referencia: {
        tipo_evento: evento,
        venta_id: venta.id,
        numero_venta: venta.numero_factura,
      },
      prioridad: "Info",
    });
  } catch (_error) {
    // Las notificaciones no deben romper el flujo principal.
  }
}

async function validarClienteActivo(clienteId, transaction) {
  const cliente = await models.Cliente.findOne({
    where: { id: clienteId, activo: true },
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });

  if (!cliente) throw badRequest("Cliente no encontrado o inactivo");
  return cliente;
}

async function bloquearOrigenesProduccionEntrega(detalles, transaction) {
  const origenIds = [...new Set(detalles.map((detalle) => Number(detalle.produccion_detalle_origen_id)))]
    .filter((id) => Number.isInteger(id) && id > 0)
    .sort((a, b) => a - b);

  const rows = await models.ProduccionDetalle.findAll({
    where: { id: { [Op.in]: origenIds } },
    transaction,
    lock: transaction.LOCK.UPDATE,
    order: [["id", "ASC"]],
  });

  if (rows.length !== origenIds.length) {
    throw badRequest("Uno o mas produccion_detalle_origen_id no existen");
  }
}

async function validarEntregaDetallesContraProduccion(tipoVenta, detalles, transaction) {
  for (const detalle of detalles) {
    const disponibilidad = await produccionService.obtenerDisponibilidadComercialPorDetalle(
      {
        produccion_detalle_origen_id: detalle.produccion_detalle_origen_id,
        clasificacion: tipoVenta,
      },
      { transaction }
    );

    if (Number(disponibilidad.lote_id) !== Number(detalle.lote_id)) {
      throw badRequest(
        `El lote ${detalle.lote_id} no corresponde a produccion_detalle_origen_id ${detalle.produccion_detalle_origen_id}`
      );
    }

    if (Number(detalle.cantidad_gavetas) > Number(disponibilidad.disponible_ventas) + 1e-9) {
      throw badRequest(
        `La entrega excede disponibilidad del origen ${detalle.produccion_detalle_origen_id}. Disponible: ${qtyString(
          disponibilidad.disponible_ventas
        )}`
      );
    }
  }
}

async function assertDetallesVentaDentroDeFinca(venta, detalles, transaction) {
  const loteIds = [...new Set(detalles.map((detalle) => Number(detalle.lote_id)).filter((id) => id > 0))];
  const lotes = await models.Lote.findAll({
    where: { id: { [Op.in]: loteIds } },
    attributes: ["id", "finca_id", "estado"],
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });

  if (lotes.length !== loteIds.length) {
    throw badRequest("Uno o más lotes de entrega no existen");
  }

  const fincaIds = [...new Set(lotes.map((lote) => Number(lote.finca_id)))];
  if (fincaIds.length !== 1) {
    throw badRequest("Una venta no puede mezclar lotes de distintas fincas");
  }
  if (Number(venta.finca_id) !== fincaIds[0]) {
    throw badRequest("Los lotes de la venta no corresponden a la finca seleccionada");
  }
  for (const lote of lotes) {
    if (lote.estado !== "Activo") {
      throw conflict("No se puede registrar una venta con lotes inactivos");
    }
  }
}

function evaluarConsistenciaEntregaLiquidacion(tipoVenta, entregaDetalles, liquidacionDetalles) {
  const totalGavetas = toQty(sumRows(entregaDetalles, "cantidad_gavetas"));
  const totalKilos = toWeight(sumRows(liquidacionDetalles, "kilos"));
  const config = LIQUIDACION_CONSISTENCY_CONFIG[tipoVenta] || LIQUIDACION_CONSISTENCY_CONFIG[TIPOS_VENTA.NACIONAL];
  const ratio = totalGavetas > 0 ? toWeight(totalKilos / totalGavetas) : null;
  const fueraDeRango =
    ratio != null &&
    (ratio < Number(config.min_kg_por_gaveta) || ratio > Number(config.max_kg_por_gaveta));
  const payload = {
    control: "ENTREGA_LIQUIDACION_RATIO",
    tipo_venta: tipoVenta,
    gavetas_entregadas: totalGavetas,
    kilos_liquidados: totalKilos,
    ratio_kg_por_gaveta: ratio,
    rango_permitido: {
      min_kg_por_gaveta: Number(config.min_kg_por_gaveta),
      max_kg_por_gaveta: Number(config.max_kg_por_gaveta),
    },
    resultado: fueraDeRango ? "FUERA_DE_RANGO" : "OK",
  };

  return {
    alerta: fueraDeRango,
    mensaje: fueraDeRango
      ? `La liquidacion registro ${weightString(totalKilos)} kg para ${qtyString(
          totalGavetas
        )} gavetas entregadas (${weightString(ratio)} kg/gaveta), fuera del rango tecnico ${config.min_kg_por_gaveta}-${config.max_kg_por_gaveta}.`
      : null,
    payload,
  };
}

function buildFacturaSnapshot(venta, liquidacion) {
  const detalles = (liquidacion?.detalles || []).map((detalle) => ({
    id: Number(detalle.id),
    clasificacion: detalle.clasificacion,
    kilos: toWeight(detalle.kilos),
    precio_unitario: toMoney(detalle.precio_unitario),
    total: toMoney(detalle.total),
  }));

  return {
    venta_id: Number(venta.id),
    liquidacion_id: Number(liquidacion.id),
    numero_recibo: liquidacion.numero_recibo,
    tipo: liquidacion.tipo,
    fecha_liquidacion: liquidacion.fecha,
    observaciones_liquidacion: liquidacion.observaciones || null,
    detalles,
  };
}

async function resolveEntregaDetallesVenta(ventaId, transaction) {
  const entrega = await models.EntregaVenta.findOne({
    where: { venta_id: ventaId },
    include: [{ model: models.EntregaDetalle, as: "detalles", required: false }],
    transaction,
  });

  if (!entrega) throw conflict("La venta no tiene entrega registrada");
  return entrega;
}

async function resolveLiquidacionVenta(ventaId, transaction) {
  return models.LiquidacionCliente.findOne({
    where: { venta_id: ventaId },
    include: [{ model: models.LiquidacionDetalle, as: "detalles", required: false }],
    transaction,
  });
}

async function resolveFacturaVenta(ventaId, transaction) {
  return models.FacturaVenta.findOne({
    where: { venta_id: ventaId },
    transaction,
  });
}

async function resolveDevolucionesVenta(ventaId, transaction) {
  return models.DevolucionVenta.findAll({
    where: { venta_id: ventaId },
    include: [
      {
        model: models.DevolucionDetalle,
        as: "detalles",
        required: false,
      },
    ],
    transaction,
  });
}

async function construirRespuestaVentaConDisponibilidad(venta) {
  const lotes = getEntregaLoteIds(venta);
  const disponibilidad_lotes = await Promise.all(
    lotes.map(async (loteId) => ({
      lote_id: loteId,
      disponibilidad: await produccionService.obtenerDisponibilidadVentaPorLote(loteId),
    }))
  );

  return {
    ...mapVentaDetalle(venta),
    disponibilidad_lotes,
    disponibilidad_lote: disponibilidad_lotes[0]?.disponibilidad || null,
  };
}

exports.obtenerDisponibilidadLote = async (currentUserOrLoteId, maybeLoteId) => {
  const currentUser = isActorLike(currentUserOrLoteId) ? currentUserOrLoteId : null;
  const loteIdNumber = asPositiveInteger(currentUser ? maybeLoteId : currentUserOrLoteId, "lote_id");
  if (currentUser) {
    await assertCurrentUserCanOperateLote(currentUser, loteIdNumber);
  }
  const lote = await models.Lote.findByPk(loteIdNumber, {
    include: [{ model: models.Finca, as: "finca", attributes: ["id", "nombre"] }],
  });

  if (!lote) throw notFound("Lote no encontrado");

  return {
    lote: {
      id: Number(lote.id),
      nombre: lote.nombre,
      finca: lote.finca
        ? {
            id: Number(lote.finca.id),
            nombre: lote.finca.nombre,
          }
        : null,
    },
    disponibilidad: await produccionService.obtenerDisponibilidadVentaPorLote(loteIdNumber, { currentUser }),
  };
};

exports.crearVentaBorrador = async (currentUser, payload = {}) => {
  assertPuedeCrearOEntregar(currentUser);

  const clienteId = asPositiveInteger(payload.cliente_id, "cliente_id");
  const fincaId = asPositiveInteger(payload.finca_id, "finca_id");
  const tipoVenta = normalizeTipoVenta(payload.tipo || payload.tipo_venta);
  const observaciones = normalizeText(payload.observaciones ?? payload.observacion);

  let ventaId = null;

  try {
    await sequelize.transaction(async (transaction) => {
      await assertCurrentUserCanOperateFinca(currentUser, fincaId, { transaction });
      await validarClienteActivo(clienteId, transaction);

      const numeroVenta = await generarNumeroVenta({ transaction });
      const venta = await models.Venta.create(
        {
          numero_factura: numeroVenta,
          cliente_id: clienteId,
          finca_id: fincaId,
          tipo_venta: tipoVenta,
          estado: ESTADOS_VENTA.BORRADOR,
          fecha_entrega: null,
          fecha_liquidacion: null,
          fecha_facturacion: null,
          numero_recibo: null,
          lote_id: null,
          gavetas_entregadas: "0.00",
          gavetas_devueltas: "0.00",
          gavetas_utiles: null,
          gavetas_merma: "0.00",
          subtotal: "0.00",
          total: "0.00",
          forma_pago: null,
          observacion: observaciones,
          observacion_pago: null,
          creado_por: currentUser.sub,
          liquidado_por: null,
          pagado_por: null,
          fecha_pago: null,
          reclasificacion_destino: null,
          reclasificacion_gavetas: "0.00",
        },
        { transaction }
      );

      ventaId = Number(venta.id);
    });
  } catch (error) {
    if (error?.name === "SequelizeUniqueConstraintError") {
      throw conflict("No se pudo generar un numero de venta unico");
    }
    throw error;
  }

  const venta = await cargarVenta(ventaId);
  await emitirEventoVenta(currentUser, venta, "VENTA_BORRADOR");
  return mapVentaDetalle(venta);
};

exports.registrarEntregaVenta = async (currentUser, id, payload = {}) => {
  assertPuedeCrearOEntregar(currentUser);

  const ventaId = asPositiveInteger(id, "venta_id");
  const fecha = normalizeDate(payload.fecha, { fieldName: "fecha", fallbackToday: true });
  const observaciones = normalizeText(payload.observaciones ?? payload.observacion);
  const detalles = normalizeEntregaDetalles(payload.detalles);

  await sequelize.transaction(async (transaction) => {
    const venta = await cargarVentaBloqueada(ventaId, transaction);
    await assertCurrentUserCanOperateFinca(currentUser, venta.finca_id, { transaction });
    assertVentaState(
      venta,
      [ESTADOS_VENTA.BORRADOR],
      "Solo se puede registrar entrega sobre ventas en BORRADOR"
    );

    const entregaExistente = await models.EntregaVenta.findOne({
      where: { venta_id: venta.id },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (entregaExistente) {
      throw conflict("La venta ya tiene una entrega registrada");
    }

    await bloquearOrigenesProduccionEntrega(detalles, transaction);
    await validarEntregaDetallesContraProduccion(venta.tipo_venta, detalles, transaction);
    await assertDetallesVentaDentroDeFinca(venta, detalles, transaction);

    const entrega = await models.EntregaVenta.create(
      {
        venta_id: venta.id,
        fecha,
        observaciones,
      },
      { transaction }
    );

    await models.EntregaDetalle.bulkCreate(
      detalles.map((detalle) => ({
        entrega_id: entrega.id,
        produccion_detalle_origen_id: detalle.produccion_detalle_origen_id,
        lote_id: detalle.lote_id,
        cantidad_gavetas: qtyString(detalle.cantidad_gavetas),
      })),
      { transaction }
    );

    const lotes = [...new Set(detalles.map((detalle) => detalle.lote_id))];
    venta.estado = ESTADOS_VENTA.ENTREGADA;
    venta.fecha_entrega = fecha;
    venta.lote_id = lotes.length === 1 ? lotes[0] : null;
    venta.gavetas_entregadas = qtyString(sumRows(detalles, "cantidad_gavetas"));
    await venta.save({ transaction });
  });

  const venta = await cargarVenta(ventaId);
  await emitirEventoVenta(currentUser, venta, "VENTA_ENTREGADA");
  return construirRespuestaVentaConDisponibilidad(venta);
};

exports.registrarLiquidacionCliente = async (currentUser, id, payload = {}) => {
  assertPuedeLiquidarOFacturar(currentUser);

  const ventaId = asPositiveInteger(id, "venta_id");
  const numeroRecibo = normalizeText(payload.numero_recibo, { upper: true });
  if (!numeroRecibo) throw badRequest("numero_recibo es obligatorio");

  const fecha = normalizeDate(payload.fecha, { fieldName: "fecha", fallbackToday: true });
  const observaciones = normalizeText(payload.observaciones ?? payload.observacion);

  await sequelize.transaction(async (transaction) => {
    const venta = await cargarVentaBloqueada(ventaId, transaction);
    await assertFincaScope(currentUser, venta.finca_id, { transaction });
    assertVentaState(
      venta,
      [ESTADOS_VENTA.ENTREGADA],
      "No se puede registrar liquidacion si la venta no esta ENTREGADA"
    );

    const entrega = await resolveEntregaDetallesVenta(venta.id, transaction);
    if (!entrega.detalles?.length) {
      throw conflict("La venta no tiene detalle de entrega");
    }

    const liquidacionExistente = await resolveLiquidacionVenta(venta.id, transaction);
    if (liquidacionExistente) {
      throw conflict("La venta ya tiene una liquidacion registrada");
    }

    const numeroReciboDuplicado = await models.LiquidacionCliente.findOne({
      where: { numero_recibo: numeroRecibo },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (numeroReciboDuplicado) {
      throw conflict("numero_recibo ya existe");
    }

    const detalles = normalizeLiquidacionDetalles(venta.tipo_venta, payload.detalles);
    const consistencia = evaluarConsistenciaEntregaLiquidacion(
      venta.tipo_venta,
      entrega.detalles || [],
      detalles
    );
    const liquidacion = await models.LiquidacionCliente.create(
      {
        venta_id: venta.id,
        numero_recibo: numeroRecibo,
        tipo: venta.tipo_venta,
        fecha,
        observaciones,
        consistencia_alerta: consistencia.alerta,
        consistencia_alerta_mensaje: consistencia.mensaje,
        consistencia_alerta_payload: consistencia.payload,
      },
      { transaction }
    );

    await models.LiquidacionDetalle.bulkCreate(
      detalles.map((detalle) => ({
        liquidacion_id: liquidacion.id,
        clasificacion: detalle.clasificacion,
        kilos: weightString(detalle.kilos),
        precio_unitario: Number(detalle.precio_unitario).toFixed(4),
        total: moneyString(detalle.total),
      })),
      { transaction }
    );

    const totalLiquidado = sumRows(detalles, "total");
    venta.estado = ESTADOS_VENTA.LIQUIDADA;
    venta.numero_recibo = numeroRecibo;
    venta.fecha_liquidacion = fecha;
    venta.subtotal = moneyString(totalLiquidado);
    venta.total = moneyString(totalLiquidado);
    venta.liquidado_por = currentUser.sub;
    await venta.save({ transaction });
  });

  const venta = await cargarVenta(ventaId);
  await emitirEventoVenta(currentUser, venta, "VENTA_LIQUIDADA");
  return construirRespuestaVentaConDisponibilidad(venta);
};

exports.registrarFacturaVenta = async (currentUser, id, payload = {}) => {
  assertPuedeLiquidarOFacturar(currentUser);

  const ventaId = asPositiveInteger(id, "venta_id");
  const formaPago = normalizeFormaPago(payload.forma_pago);
  const fecha = normalizeDate(payload.fecha, { fieldName: "fecha", fallbackToday: true });
  const observaciones = normalizeText(payload.observaciones ?? payload.observacion);

  await sequelize.transaction(async (transaction) => {
    const venta = await cargarVentaBloqueada(ventaId, transaction);
    await assertFincaScope(currentUser, venta.finca_id, { transaction });
    assertVentaState(
      venta,
      [ESTADOS_VENTA.LIQUIDADA, ESTADOS_VENTA.CON_AJUSTES],
      "Solo se puede facturar una venta liquidada o con ajustes"
    );

    const liquidacion = await resolveLiquidacionVenta(venta.id, transaction);
    if (!liquidacion || !liquidacion.detalles?.length) {
      throw conflict("No se puede facturar sin liquidacion");
    }

    const facturaExistente = await resolveFacturaVenta(venta.id, transaction);
    if (facturaExistente) {
      throw conflict("La venta ya tiene factura registrada");
    }

    const totalLiquidado = sumRows(liquidacion.detalles, "total");
    const totalInformado = payload.total == null
      ? toMoney(totalLiquidado)
      : toMoney(asNonNegativeNumber(payload.total, "total"));

    if (Math.abs(totalInformado - toMoney(totalLiquidado)) > 0.01) {
      throw badRequest("El total de la factura no coincide con la liquidacion");
    }

    const snapshot = buildFacturaSnapshot(venta, liquidacion);

    await models.FacturaVenta.create(
      {
        venta_id: venta.id,
        total: moneyString(totalLiquidado),
        total_snapshot: moneyString(totalLiquidado),
        detalle_snapshot_json: snapshot,
        forma_pago: formaPago,
        fecha,
        observaciones,
      },
      { transaction }
    );

    venta.estado = ESTADOS_VENTA.FACTURADA;
    venta.forma_pago = formaPago;
    venta.fecha_facturacion = fecha;
    venta.fecha_pago = null;
    venta.total = moneyString(totalLiquidado);
    venta.observacion_pago = null;
    venta.pagado_por = null;
    await venta.save({ transaction });
  });

  const venta = await cargarVenta(ventaId);
  await emitirEventoVenta(currentUser, venta, "VENTA_FACTURADA");
  return construirRespuestaVentaConDisponibilidad(venta);
};

exports.registrarDevolucionVenta = async (currentUser, id, payload = {}) => {
  assertPuedeRegistrarDevolucion(currentUser);

  const ventaId = asPositiveInteger(id, "venta_id");
  const fecha = normalizeDate(payload.fecha, { fieldName: "fecha", fallbackToday: true });
  const motivo = normalizeText(payload.motivo);
  const observaciones = normalizeText(payload.observaciones ?? payload.observacion);

  await sequelize.transaction(async (transaction) => {
    const venta = await cargarVentaBloqueada(ventaId, transaction);
    await assertFincaScope(currentUser, venta.finca_id, { transaction });
    assertVentaState(
      venta,
      [ESTADOS_VENTA.LIQUIDADA, ESTADOS_VENTA.FACTURADA, ESTADOS_VENTA.CON_AJUSTES],
      "La devolucion solo se puede registrar despues de la liquidacion"
    );

    const entrega = await resolveEntregaDetallesVenta(venta.id, transaction);
    const detalles = normalizeDevolucionDetalles(venta.tipo_venta, payload.detalles);
    const devolucionesPrevias = await resolveDevolucionesVenta(venta.id, transaction);

    const entregaPorLinea = new Map();
    const lineasPorOrigen = new Map();
    for (const detalleEntrega of entrega.detalles || []) {
      const entregaDetalleId = Number(detalleEntrega.id);
      const origenId = Number(detalleEntrega.produccion_detalle_origen_id);
      entregaPorLinea.set(entregaDetalleId, detalleEntrega);
      if (!lineasPorOrigen.has(origenId)) {
        lineasPorOrigen.set(origenId, []);
      }
      lineasPorOrigen.get(origenId).push(detalleEntrega);
    }

    const devueltoPorLinea = new Map();
    for (const devolucion of devolucionesPrevias) {
      for (const detalle of devolucion.detalles || []) {
        const entregaDetalleId = Number(detalle.entrega_detalle_id);
        devueltoPorLinea.set(
          entregaDetalleId,
          toQty(
            (devueltoPorLinea.get(entregaDetalleId) || 0) +
              Number(detalle.cantidad_gavetas || 0)
          )
        );
      }
    }

    const detallesResueltos = detalles.map((detalle, idx) => {
      const lineasOrigen = lineasPorOrigen.get(Number(detalle.produccion_detalle_origen_id)) || [];
      const entregaDetalle = detalle.entrega_detalle_id
        ? entregaPorLinea.get(Number(detalle.entrega_detalle_id))
        : lineasOrigen.length === 1
          ? lineasOrigen[0]
          : null;

      if (!entregaDetalle) {
        throw badRequest(
          `No se pudo resolver la linea de entrega para la devolucion en fila ${idx + 1}`
        );
      }
      if (Number(entregaDetalle.produccion_detalle_origen_id) !== Number(detalle.produccion_detalle_origen_id)) {
        throw badRequest(`entrega_detalle_id invalido en fila ${idx + 1} para el origen indicado`);
      }

      return {
        ...detalle,
        entrega_detalle_id: Number(entregaDetalle.id),
      };
    });

    for (const detalle of detallesResueltos) {
      const entregado = Number(
        entregaPorLinea.get(Number(detalle.entrega_detalle_id))?.cantidad_gavetas || 0
      );
      if (entregado <= 0) {
        throw badRequest(`La linea de entrega ${detalle.entrega_detalle_id} no existe en esta venta`);
      }

      const devueltoPrevio = Number(devueltoPorLinea.get(Number(detalle.entrega_detalle_id)) || 0);
      if (devueltoPrevio + Number(detalle.cantidad_gavetas) > entregado + 1e-9) {
        throw badRequest(
          `La devolucion excede lo entregado para la linea ${detalle.entrega_detalle_id}`
        );
      }

      await produccionService.registrarDevolucionDesdeVenta(
        currentUser,
        {
          venta_id: venta.id,
          entrega_detalle_id: detalle.entrega_detalle_id,
          produccion_detalle_origen_id: detalle.produccion_detalle_origen_id,
          clasificacion_origen: detalle.clasificacion_origen,
          clasificacion_destino: detalle.clasificacion_destino,
          cantidad: detalle.cantidad_gavetas,
          fecha,
          observacion: observaciones || motivo || `Devolucion venta ${venta.numero_factura}`,
        },
        { transaction, venta }
      );
    }

    const devolucion = await models.DevolucionVenta.create(
      {
        venta_id: venta.id,
        fecha,
        motivo,
        observaciones,
      },
      { transaction }
    );

    await models.DevolucionDetalle.bulkCreate(
      detallesResueltos.map((detalle) => ({
        devolucion_id: devolucion.id,
        entrega_detalle_id: detalle.entrega_detalle_id,
        produccion_detalle_origen_id: detalle.produccion_detalle_origen_id,
        clasificacion_origen: detalle.clasificacion_origen,
        clasificacion_destino: detalle.clasificacion_destino,
        cantidad_gavetas: qtyString(detalle.cantidad_gavetas),
      })),
      { transaction }
    );

    const totalPrevio = sumRows(
      devolucionesPrevias.flatMap((devolucionRow) => devolucionRow.detalles || []),
      "cantidad_gavetas"
    );
    venta.estado = ESTADOS_VENTA.CON_AJUSTES;
    venta.gavetas_devueltas = qtyString(totalPrevio + sumRows(detallesResueltos, "cantidad_gavetas"));
    await venta.save({ transaction });
  });

  const venta = await cargarVenta(ventaId);
  await emitirEventoVenta(currentUser, venta, "VENTA_DEVUELTA");
  return construirRespuestaVentaConDisponibilidad(venta);
};

exports.cerrarVenta = async (currentUser, id) => {
  assertPuedeLiquidarOFacturar(currentUser);

  const ventaId = asPositiveInteger(id, "venta_id");

  await sequelize.transaction(async (transaction) => {
    const venta = await cargarVentaBloqueada(ventaId, transaction);
    await assertFincaScope(currentUser, venta.finca_id, { transaction });
    assertVentaState(
      venta,
      [ESTADOS_VENTA.FACTURADA, ESTADOS_VENTA.CON_AJUSTES],
      "Solo se puede cerrar una venta facturada o con ajustes resueltos"
    );

    const [entrega, liquidacion, factura] = await Promise.all([
      resolveEntregaDetallesVenta(venta.id, transaction),
      resolveLiquidacionVenta(venta.id, transaction),
      resolveFacturaVenta(venta.id, transaction),
    ]);

    if (!entrega?.detalles?.length) {
      throw conflict("No se puede cerrar una venta sin entrega");
    }
    if (!liquidacion?.detalles?.length) {
      throw conflict("No se puede cerrar una venta sin liquidacion");
    }
    if (!factura) {
      throw conflict("No se puede cerrar una venta sin factura");
    }

    venta.estado = ESTADOS_VENTA.CERRADA;
    await venta.save({ transaction });
  });

  const venta = await cargarVenta(ventaId);
  await emitirEventoVenta(currentUser, venta, "VENTA_CERRADA");
  return construirRespuestaVentaConDisponibilidad(venta);
};

exports.anularVenta = async (currentUser, id) => {
  assertPuedeLiquidarOFacturar(currentUser);

  const ventaId = asPositiveInteger(id, "venta_id");

  await sequelize.transaction(async (transaction) => {
    const venta = await cargarVentaBloqueada(ventaId, transaction);
    await assertFincaScope(currentUser, venta.finca_id, { transaction });

    if (venta.estado === ESTADOS_VENTA.ANULADA) {
      throw conflict("La venta ya esta anulada");
    }

    const [entrega, liquidacion, factura, devoluciones] = await Promise.all([
      models.EntregaVenta.findOne({ where: { venta_id: venta.id }, transaction }),
      resolveLiquidacionVenta(venta.id, transaction),
      resolveFacturaVenta(venta.id, transaction),
      resolveDevolucionesVenta(venta.id, transaction),
    ]);

    if ((devoluciones || []).length > 0) {
      throw conflict("No se puede anular una venta con devoluciones");
    }
    if (factura) {
      throw conflict("No se puede anular una venta con factura");
    }
    if (liquidacion || venta.estado === ESTADOS_VENTA.LIQUIDADA) {
      throw conflict("No se puede anular una venta liquidada. Debe resolverse por flujo administrativo");
    }
    if ([ESTADOS_VENTA.CON_AJUSTES, ESTADOS_VENTA.FACTURADA, ESTADOS_VENTA.CERRADA].includes(venta.estado)) {
      throw conflict("No se puede anular una venta con ajustes, facturada o cerrada");
    }

    assertVentaState(
      venta,
      [ESTADOS_VENTA.BORRADOR, ESTADOS_VENTA.ENTREGADA],
      "Solo se pueden anular ventas en BORRADOR o ENTREGADA"
    );
    if (venta.estado === ESTADOS_VENTA.ENTREGADA && !entrega) {
      throw conflict("La venta ENTREGADA no tiene entrega persistida para revertir su compromiso comercial");
    }

    venta.estado = ESTADOS_VENTA.ANULADA;
    await venta.save({ transaction });
  });

  const venta = await cargarVenta(ventaId);
  await emitirEventoVenta(currentUser, venta, "VENTA_ANULADA");
  return construirRespuestaVentaConDisponibilidad(venta);
};

exports.listarVentas = async (currentUserOrQuery = {}, maybeQuery) => {
  const currentUser = isActorLike(currentUserOrQuery) ? currentUserOrQuery : null;
  const query = currentUser ? (maybeQuery || {}) : (currentUserOrQuery || {});
  const where = {};
  const q = normalizeText(query.q);

  if (q) {
    where[Op.or] = [
      { numero_factura: { [Op.iLike]: `%${q}%` } },
      { numero_recibo: { [Op.iLike]: `%${q}%` } },
      { "$cliente.nombre$": { [Op.iLike]: `%${q}%` } },
      { "$cliente.identificacion$": { [Op.iLike]: `%${q}%` } },
    ];
  }

  if (query.cliente_id) {
    where.cliente_id = asPositiveInteger(query.cliente_id, "cliente_id");
  }
  if (query.finca_id) {
    where.finca_id = asPositiveInteger(query.finca_id, "finca_id");
  }

  if (query.estado) {
    const estado = normalizeText(query.estado, { upper: true });
    if (!Object.values(ESTADOS_VENTA).includes(estado)) {
      throw badRequest("estado invalido");
    }
    where.estado = estado;
  }

  if (query.tipo || query.tipo_venta) {
    where.tipo_venta = normalizeTipoVenta(query.tipo || query.tipo_venta);
  }

  const desde = normalizeDate(query.desde, { fieldName: "desde" });
  const hasta = normalizeDate(query.hasta, { fieldName: "hasta" });
  if (desde && hasta && desde > hasta) {
    throw badRequest("El rango de fechas es invalido");
  }
  if (desde || hasta) {
    where.created_at = {
      ...(desde ? { [Op.gte]: desde } : {}),
      ...(hasta ? { [Op.lte]: hasta } : {}),
    };
  }

  const page = Math.max(1, Number(query.page || 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize || query.limit || 20) || 20));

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

  const { rows, count } = await models.Venta.findAndCountAll({
    where,
    include: [
      {
        model: models.Finca,
        as: "finca",
        attributes: ["id", "nombre", "estado"],
      },
      {
        model: models.Cliente,
        as: "cliente",
        attributes: ["id", "nombre", "identificacion"],
      },
      {
        model: models.EntregaVenta,
        as: "entrega",
        required: false,
        include: [
          {
            model: models.EntregaDetalle,
            as: "detalles",
            required: false,
            include: [
              {
                model: models.Lote,
                as: "lote",
                attributes: ["id", "nombre"],
                include: [{ model: models.Finca, as: "finca", attributes: ["id", "nombre"] }],
              },
            ],
          },
        ],
      },
      {
        model: models.LiquidacionCliente,
        as: "liquidacion",
        required: false,
        include: [{ model: models.LiquidacionDetalle, as: "detalles", required: false }],
      },
      {
        model: models.FacturaVenta,
        as: "factura",
        required: false,
      },
      {
        model: models.CobroVenta,
        as: "cobros",
        required: false,
      },
    ],
    distinct: true,
    order: [["id", "DESC"]],
    limit: pageSize,
    offset: (page - 1) * pageSize,
  });

  return {
    total: count,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(count / pageSize)),
    data: rows.map(mapVentaLista),
  };
};

exports.obtenerVenta = async (currentUserOrId, maybeId) => {
  const currentUser = isActorLike(currentUserOrId) ? currentUserOrId : null;
  const ventaId = asPositiveInteger(currentUser ? maybeId : currentUserOrId, "venta_id");
  const venta = await cargarVenta(ventaId);
  if (!venta) throw notFound("Venta no encontrada");
  if (currentUser) {
    await assertFincaScope(currentUser, venta.finca_id);
  }
  return construirRespuestaVentaConDisponibilidad(venta);
};

exports.constants = {
  TIPOS_VENTA,
  ESTADOS_VENTA,
  FORMAS_PAGO: [...FORMAS_PAGO],
  CLASIFICACIONES_LIQUIDACION,
  DESTINOS_DEVOLUCION,
};
