const { Op } = require("sequelize");
const { randomUUID } = require("crypto");
const { models, sequelize } = require("../../db");
const { computeTotalNeto } = require("../nomina/nomina.helpers");
const { assertFincaScope, listScopedFincaIds } = require("../fincas/fincaScope.service");

const TIPOS_CUENTA = Object.freeze(["CAJA", "BANCO"]);
const ESTADOS_CUENTA = Object.freeze(["ACTIVA", "INACTIVA"]);
const TIPOS_MOVIMIENTO = Object.freeze(["INGRESO", "SALIDA"]);
const ORIGENES_MOVIMIENTO = Object.freeze(["VENTA", "COMPRA", "NOMINA", "AJUSTE", "TRANSFERENCIA"]);
const METODOS_PAGO = Object.freeze(["EFECTIVO", "TRANSFERENCIA"]);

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

function normalizeText(value, { upper = false } = {}) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  return upper ? text.toUpperCase() : text;
}

function asPositiveInteger(value, fieldName) {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) {
    throw badRequest(`${fieldName} debe ser un entero positivo`);
  }
  return number;
}

function roundMoney(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

function moneyString(value) {
  return roundMoney(value).toFixed(2);
}

function asPositiveMoney(value, fieldName) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    throw badRequest(`${fieldName} debe ser mayor a 0`);
  }
  return roundMoney(number);
}

function asNonNegativeMoney(value, fieldName) {
  const number = Number(value ?? 0);
  if (!Number.isFinite(number) || number < 0) {
    throw badRequest(`${fieldName} debe ser mayor o igual a 0`);
  }
  return roundMoney(number);
}

function normalizeDate(value, { fieldName = "fecha", fallbackToday = false } = {}) {
  if (value === undefined || value === null || value === "") {
    if (!fallbackToday) {
      throw badRequest(`${fieldName} es obligatoria`);
    }
    return new Date().toISOString().slice(0, 10);
  }

  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) {
    throw badRequest(`${fieldName} invalida`);
  }
  return date.toISOString().slice(0, 10);
}

function normalizeTipoCuenta(value) {
  const tipo = normalizeText(value, { upper: true });
  if (!tipo || !TIPOS_CUENTA.includes(tipo)) {
    throw badRequest(`tipo invalido. Valores permitidos: ${TIPOS_CUENTA.join(", ")}`);
  }
  return tipo;
}

function normalizeEstadoCuenta(value) {
  if (value == null || value === "") return "ACTIVA";
  const estado = normalizeText(value, { upper: true });
  if (!ESTADOS_CUENTA.includes(estado)) {
    throw badRequest(`estado invalido. Valores permitidos: ${ESTADOS_CUENTA.join(", ")}`);
  }
  return estado;
}

function normalizeMetodoPago(value) {
  const metodo = normalizeText(value, { upper: true });
  if (!metodo || !METODOS_PAGO.includes(metodo)) {
    throw badRequest(`metodo_pago invalido. Valores permitidos: ${METODOS_PAGO.join(", ")}`);
  }
  return metodo;
}

function normalizeTipoMovimiento(value) {
  const tipo = normalizeText(value, { upper: true });
  if (!tipo || !TIPOS_MOVIMIENTO.includes(tipo)) {
    throw badRequest(`tipo invalido. Valores permitidos: ${TIPOS_MOVIMIENTO.join(", ")}`);
  }
  return tipo;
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

function sumMapped(rows, field) {
  return roundMoney((rows || []).reduce((acc, row) => acc + Number(row?.[field] || 0), 0));
}

function mapCuentaTesoreria(cuenta, extras = {}) {
  if (!cuenta) return null;
  return {
    id: Number(cuenta.id),
    nombre: cuenta.nombre,
    tipo: cuenta.tipo,
    saldo_actual: moneyString(cuenta.saldo_actual),
    estado: cuenta.estado,
    created_at: cuenta.created_at,
    updated_at: cuenta.updated_at,
    ...extras,
  };
}

function mapMovimientoTesoreria(movimiento) {
  if (!movimiento) return null;
  return {
    id: Number(movimiento.id),
    cuenta_id: Number(movimiento.cuenta_id),
    cuenta: movimiento.cuenta ? mapCuentaTesoreria(movimiento.cuenta) : null,
    tipo: movimiento.tipo,
    origen_tipo: movimiento.origen_tipo,
    origen_id: movimiento.origen_id == null ? null : Number(movimiento.origen_id),
    monto: moneyString(movimiento.monto),
    fecha: movimiento.fecha,
    observacion: movimiento.observacion || null,
    transferencia_id: movimiento.transferencia_id || null,
    finca_ids: movimiento.finca_ids || [],
    finca: movimiento.finca || null,
    created_at: movimiento.created_at,
    updated_at: movimiento.updated_at,
  };
}

async function resolveMovimientoFincaIds(movimiento, transaction) {
  if (!movimiento?.origen_tipo || movimiento.origen_id == null) return [];

  if (movimiento.origen_tipo === "VENTA") {
    const venta = await models.Venta.findByPk(movimiento.origen_id, {
      attributes: ["finca_id"],
      transaction,
    });
    return venta?.finca_id ? [Number(venta.finca_id)] : [];
  }

  if (movimiento.origen_tipo === "COMPRA") {
    const compra = await models.Compra.findByPk(movimiento.origen_id, {
      attributes: ["finca_id"],
      transaction,
    });
    return compra?.finca_id ? [Number(compra.finca_id)] : [];
  }

  if (movimiento.origen_tipo === "NOMINA") {
    const detalle = await models.NominaDetalle.findByPk(movimiento.origen_id, {
      attributes: ["resumen_actividades"],
      transaction,
    });
    const actividades = Array.isArray(detalle?.resumen_actividades?.actividades)
      ? detalle.resumen_actividades.actividades
      : [];
    return [...new Set(actividades.map((actividad) => Number(actividad.finca_id)).filter((id) => id > 0))];
  }

  return [];
}

async function enrichMovimientoWithFinca(movimiento, transaction) {
  const fincaIds = await resolveMovimientoFincaIds(movimiento, transaction);
  let finca = null;
  if (fincaIds.length === 1) {
    const fincaRow = await models.Finca.findByPk(fincaIds[0], {
      attributes: ["id", "nombre", "estado"],
      transaction,
    });
    finca = fincaRow
      ? { id: Number(fincaRow.id), nombre: fincaRow.nombre, estado: fincaRow.estado }
      : null;
  }

  return {
    ...mapMovimientoTesoreria(movimiento),
    finca_ids: fincaIds,
    finca,
  };
}

function mapTurnoCaja(turno) {
  if (!turno) return null;
  return {
    id: Number(turno.id),
    cuenta_id: Number(turno.cuenta_id),
    fecha_apertura: turno.fecha_apertura,
    usuario_apertura: turno.usuario_apertura == null ? null : Number(turno.usuario_apertura),
    saldo_inicial: moneyString(turno.saldo_inicial),
    fecha_cierre: turno.fecha_cierre || null,
    usuario_cierre: turno.usuario_cierre == null ? null : Number(turno.usuario_cierre),
    saldo_final_esperado: turno.saldo_final_esperado == null ? null : moneyString(turno.saldo_final_esperado),
    saldo_final_real: turno.saldo_final_real == null ? null : moneyString(turno.saldo_final_real),
    diferencia: turno.diferencia == null ? null : moneyString(turno.diferencia),
    observacion_cierre: turno.observacion_cierre || null,
    estado: turno.estado,
    created_at: turno.created_at,
    updated_at: turno.updated_at,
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
    cuenta: pago.cuenta ? mapCuentaTesoreria(pago.cuenta) : null,
    fecha: pago.fecha,
    observaciones: pago.observaciones || null,
    created_at: pago.created_at,
    updated_at: pago.updated_at,
  };
}

function mapPagoNomina(pago) {
  if (!pago) return null;
  return {
    id: Number(pago.id),
    nomina_detalle_id: Number(pago.nomina_detalle_id),
    monto: moneyString(pago.monto),
    metodo_pago: pago.metodo_pago,
    cuenta_id: Number(pago.cuenta_id),
    cuenta_tesoreria_id: Number(pago.cuenta_id),
    cuenta: pago.cuenta ? mapCuentaTesoreria(pago.cuenta) : null,
    fecha: pago.fecha,
    observaciones: pago.observaciones || null,
    created_at: pago.created_at,
    updated_at: pago.updated_at,
  };
}

function mapCobroVenta(cobro) {
  if (!cobro) return null;
  return {
    id: Number(cobro.id),
    venta_id: Number(cobro.venta_id),
    monto: moneyString(cobro.monto),
    metodo_pago: cobro.metodo_pago,
    cuenta_id: Number(cobro.cuenta_id),
    cuenta: cobro.cuenta ? mapCuentaTesoreria(cobro.cuenta) : null,
    fecha: cobro.fecha,
    observaciones: cobro.observaciones || null,
    created_at: cobro.created_at,
    updated_at: cobro.updated_at,
  };
}

async function loadCuentaById(cuentaId, transaction, { lock = false } = {}) {
  const options = { transaction };
  if (lock && transaction) {
    options.lock = transaction.LOCK.UPDATE;
  }

  const cuenta = await models.CuentaTesoreria.findByPk(cuentaId, options);
  if (!cuenta) throw notFound("Cuenta de tesoreria no encontrada");
  return cuenta;
}

async function ensureCuentaActiva(cuenta) {
  if (cuenta.estado !== "ACTIVA") {
    throw conflict(`La cuenta ${cuenta.nombre} esta inactiva`);
  }
}

async function ensureMetodoPagoCompatible(cuenta, metodoPago) {
  if (metodoPago === "EFECTIVO" && cuenta.tipo !== "CAJA") {
    throw badRequest("EFECTIVO solo permite cuentas tipo CAJA");
  }
  if (metodoPago === "TRANSFERENCIA" && cuenta.tipo !== "BANCO") {
    throw badRequest("TRANSFERENCIA solo permite cuentas tipo BANCO");
  }
}

async function ensureTurnoCajaAbierto(cuenta, transaction) {
  if (cuenta.tipo !== "CAJA") return null;

  const turno = await models.TurnoCaja.findOne({
    where: { cuenta_id: cuenta.id, estado: "ABIERTO" },
    transaction,
    lock: transaction?.LOCK?.UPDATE,
    order: [["id", "DESC"]],
  });

  if (!turno) {
    throw conflict(`La caja ${cuenta.nombre} no tiene un turno abierto`);
  }

  return turno;
}

function ensureSaldoSuficiente(cuenta, monto) {
  const saldoActual = roundMoney(cuenta.saldo_actual);
  if (saldoActual + 1e-9 < roundMoney(monto)) {
    throw conflict(`Saldo insuficiente en la cuenta ${cuenta.nombre}`);
  }
}

async function applyCuentaDelta(cuenta, delta, transaction) {
  const nuevoSaldo = roundMoney(Number(cuenta.saldo_actual || 0) + Number(delta || 0));
  if (nuevoSaldo < -1e-9) {
    throw conflict(`La cuenta ${cuenta.nombre} no puede quedar con saldo negativo`);
  }
  cuenta.saldo_actual = moneyString(Math.max(0, nuevoSaldo));
  await cuenta.save({ transaction });
  return cuenta;
}

async function createMovimiento({
  cuentaId,
  tipo,
  origenTipo,
  origenId = null,
  monto,
  fecha,
  observacion = null,
  transferenciaId = null,
  transaction,
}) {
  return models.MovimientoTesoreria.create(
    {
      cuenta_id: cuentaId,
      tipo,
      origen_tipo: origenTipo,
      origen_id: origenId,
      monto: moneyString(monto),
      fecha,
      observacion,
      transferencia_id: transferenciaId,
    },
    { transaction }
  );
}

async function sumMonto(model, where, transaction) {
  const total = await model.sum("monto", { where, transaction });
  return roundMoney(total || 0);
}

async function getVentaCobroSummary(ventaId, transaction) {
  const venta = await models.Venta.findByPk(ventaId, {
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });
  if (!venta) throw notFound("Venta no encontrada");
  const factura = await models.FacturaVenta.findOne({
    where: { venta_id: venta.id },
    transaction,
  });
  venta.factura = factura;
  if (!factura) {
    throw conflict("La venta aun no tiene factura registrada y no puede cobrarse");
  }
  if (venta.estado === "ANULADA") {
    throw conflict("No se puede cobrar una venta anulada");
  }

  const totalFacturado = roundMoney(factura.total_snapshot ?? factura.total ?? venta.total);
  const totalCobrado = await sumMonto(models.CobroVenta, { venta_id: venta.id }, transaction);
  const saldoPendiente = roundMoney(Math.max(totalFacturado - totalCobrado, 0));

  return { venta, totalFacturado, totalCobrado, saldoPendiente };
}

async function getCompraPagoSummary(compraId, transaction) {
  const compra = await models.Compra.findByPk(compraId, {
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });
  if (!compra) throw notFound("Compra no encontrada");
  if (compra.estado !== "ACTIVA") {
    throw conflict("Solo se pueden pagar compras activas");
  }

  const total = roundMoney(compra.total || 0);
  const totalPagado = await sumMonto(models.PagoCompra, { compra_id: compra.id }, transaction);

  return {
    compra,
    total,
    totalPagado,
    saldoPendiente: roundMoney(compra.saldo_pendiente || 0),
  };
}

async function getNominaPagoSummary(nominaDetalleId, transaction) {
  const detalle = await models.NominaDetalle.findByPk(nominaDetalleId, {
    transaction,
    lock: transaction?.LOCK?.UPDATE,
  });
  if (!detalle) throw notFound("Detalle de nomina no encontrado");
  const nominaSemana = await models.NominaSemana.findByPk(detalle.nomina_id, { transaction });
  detalle.nomina = nominaSemana;
  if (!nominaSemana || !["APROBADA", "PAGADA"].includes(nominaSemana.estado)) {
    throw conflict("Solo se puede pagar nomina aprobada");
  }

  const montoTotal = roundMoney(
    detalle.total_neto != null
      ? detalle.total_neto
      : computeTotalNeto({
          monto_definido: detalle.monto_definido,
          bonificaciones: detalle.bonificaciones,
          descuentos: detalle.descuentos,
        })
  );
  const totalPagado = await sumMonto(models.PagoNomina, { nomina_detalle_id: detalle.id }, transaction);
  const saldoPendiente = roundMoney(Math.max(montoTotal - totalPagado, 0));

  return { detalle, montoTotal, totalPagado, saldoPendiente };
}

async function loadCobrosVenta(ventaId) {
  return models.CobroVenta.findAll({
    where: { venta_id: ventaId },
    include: [{ model: models.CuentaTesoreria, as: "cuenta" }],
    order: [["id", "ASC"]],
  });
}

async function loadPagosCompra(compraId) {
  return models.PagoCompra.findAll({
    where: { compra_id: compraId },
    include: [{ model: models.CuentaTesoreria, as: "cuenta" }],
    order: [["id", "ASC"]],
  });
}

async function loadPagosNomina(nominaDetalleId) {
  return models.PagoNomina.findAll({
    where: { nomina_detalle_id: nominaDetalleId },
    include: [{ model: models.CuentaTesoreria, as: "cuenta" }],
    order: [["id", "ASC"]],
  });
}

exports.crearCuentaTesoreria = async (payload = {}) => {
  const nombre = normalizeText(payload.nombre);
  if (!nombre) throw badRequest("nombre es obligatorio");

  const tipo = normalizeTipoCuenta(payload.tipo);
  const estado = normalizeEstadoCuenta(payload.estado);
  const saldoInicial = asNonNegativeMoney(payload.saldo_inicial ?? 0, "saldo_inicial");
  const observacionInicial = normalizeText(payload.observacion_inicial ?? payload.observaciones);

  const cuenta = await sequelize.transaction(async (transaction) => {
    const duplicada = await models.CuentaTesoreria.findOne({
      where: sequelize.where(sequelize.fn("LOWER", sequelize.col("nombre")), nombre.toLowerCase()),
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (duplicada) {
      throw conflict("Ya existe una cuenta de tesoreria con ese nombre");
    }

    const created = await models.CuentaTesoreria.create(
      {
        nombre,
        tipo,
        saldo_actual: moneyString(saldoInicial),
        estado,
      },
      { transaction }
    );

    if (saldoInicial > 0) {
      await createMovimiento({
        cuentaId: created.id,
        tipo: "INGRESO",
        origenTipo: "AJUSTE",
        monto: saldoInicial,
        fecha: normalizeDate(payload.fecha_inicial, { fieldName: "fecha_inicial", fallbackToday: true }),
        observacion: observacionInicial || `Saldo inicial controlado de la cuenta ${created.nombre}`,
        transaction,
      });
    }

    return created;
  });

  return mapCuentaTesoreria(cuenta);
};

exports.listarCuentasTesoreria = async (query = {}) => {
  const where = {};
  if (query.tipo) where.tipo = normalizeTipoCuenta(query.tipo);
  if (query.estado) where.estado = normalizeEstadoCuenta(query.estado);
  if (query.q) {
    where.nombre = { [Op.iLike]: `%${String(query.q).trim()}%` };
  }

  const cuentas = await models.CuentaTesoreria.findAll({
    where,
    order: [["tipo", "ASC"], ["nombre", "ASC"]],
  });

  return cuentas.map((cuenta) => mapCuentaTesoreria(cuenta));
};

exports.obtenerCuentaTesoreria = async (id) => {
  const cuentaId = asPositiveInteger(id, "cuenta_id");
  const cuenta = await models.CuentaTesoreria.findByPk(cuentaId);
  if (!cuenta) throw notFound("Cuenta de tesoreria no encontrada");

  const [turnoAbierto, movimientos] = await Promise.all([
    models.TurnoCaja.findOne({
      where: { cuenta_id: cuenta.id, estado: "ABIERTO" },
      order: [["id", "DESC"]],
    }),
    models.MovimientoTesoreria.findAll({
      where: { cuenta_id: cuenta.id },
      order: [["id", "DESC"]],
      limit: 100,
    }),
  ]);

  return mapCuentaTesoreria(cuenta, {
    turno_abierto: mapTurnoCaja(turnoAbierto),
    movimientos: movimientos.map(mapMovimientoTesoreria),
  });
};

exports.listarMovimientosTesoreria = async (currentUserOrQuery = {}, maybeQuery) => {
  const currentUser = isActorLike(currentUserOrQuery) ? currentUserOrQuery : null;
  const query = currentUser ? (maybeQuery || {}) : (currentUserOrQuery || {});
  const where = {};
  if (query.cuenta_id) where.cuenta_id = asPositiveInteger(query.cuenta_id, "cuenta_id");
  if (query.tipo) where.tipo = normalizeTipoMovimiento(query.tipo);
  if (query.origen_tipo) {
    const origenTipo = normalizeText(query.origen_tipo, { upper: true });
    if (!ORIGENES_MOVIMIENTO.includes(origenTipo)) {
      throw badRequest(`origen_tipo invalido. Valores permitidos: ${ORIGENES_MOVIMIENTO.join(", ")}`);
    }
    where.origen_tipo = origenTipo;
  }
  const desde = normalizeText(query.desde);
  const hasta = normalizeText(query.hasta);
  if (desde && hasta) {
    where.fecha = {
      [Op.between]: [
        normalizeDate(desde, { fieldName: "desde" }),
        normalizeDate(hasta, { fieldName: "hasta" }),
      ],
    };
  } else if (desde) {
    where.fecha = { [Op.gte]: normalizeDate(desde, { fieldName: "desde" }) };
  } else if (hasta) {
    where.fecha = { [Op.lte]: normalizeDate(hasta, { fieldName: "hasta" }) };
  }

  const movimientos = await models.MovimientoTesoreria.findAll({
    where,
    include: [{ model: models.CuentaTesoreria, as: "cuenta" }],
    order: [["fecha", "DESC"], ["id", "DESC"]],
  });

  const enriched = await Promise.all(movimientos.map((movimiento) => enrichMovimientoWithFinca(movimiento)));
  if (!currentUser) return enriched;

  const scopedFincaIds = await listScopedFincaIds(currentUser);
  if (!scopedFincaIds.length) return [];
  const allowed = new Set(scopedFincaIds.map((id) => Number(id)));

  return enriched.filter((movimiento) => {
    if (!Array.isArray(movimiento.finca_ids) || movimiento.finca_ids.length === 0) {
      return true;
    }
    return movimiento.finca_ids.some((fincaId) => allowed.has(Number(fincaId)));
  });
};

exports.obtenerTurnoCajaAbierto = async (cuentaIdRaw) => {
  const cuentaId = asPositiveInteger(cuentaIdRaw, "cuenta_id");
  const cuenta = await models.CuentaTesoreria.findByPk(cuentaId);
  if (!cuenta) throw notFound("Cuenta de tesoreria no encontrada");
  if (cuenta.tipo !== "CAJA") {
    throw badRequest("Solo las cuentas tipo CAJA manejan turnos");
  }

  const turno = await models.TurnoCaja.findOne({
    where: { cuenta_id: cuentaId, estado: "ABIERTO" },
    order: [["id", "DESC"]],
  });

  return {
    cuenta: mapCuentaTesoreria(cuenta),
    turno: mapTurnoCaja(turno),
  };
};

exports.abrirTurnoCaja = async (currentUser, cuentaIdRaw, payload = {}) => {
  const cuentaId = asPositiveInteger(cuentaIdRaw, "cuenta_id");
  const actorId = getActorId(currentUser);
  if (!actorId) throw badRequest("usuario_apertura es obligatorio");

  const saldoInicialPayload = asNonNegativeMoney(payload.saldo_inicial ?? 0, "saldo_inicial");
  const fechaApertura = payload.fecha_apertura ? new Date(String(payload.fecha_apertura)) : new Date();
  if (Number.isNaN(fechaApertura.getTime())) {
    throw badRequest("fecha_apertura invalida");
  }

  const turno = await sequelize.transaction(async (transaction) => {
    const cuenta = await loadCuentaById(cuentaId, transaction, { lock: true });
    await ensureCuentaActiva(cuenta);
    if (cuenta.tipo !== "CAJA") {
      throw badRequest("Solo las cuentas tipo CAJA pueden abrir turno");
    }

    const turnoExistente = await models.TurnoCaja.findOne({
      where: { cuenta_id: cuenta.id, estado: "ABIERTO" },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (turnoExistente) {
      throw conflict("La caja ya tiene un turno abierto");
    }

    const saldoActual = roundMoney(cuenta.saldo_actual || 0);
    if (Math.abs(saldoInicialPayload - saldoActual) > 0.01) {
      throw conflict(`saldo_inicial debe coincidir con el saldo actual de la caja (${moneyString(saldoActual)})`);
    }

    return models.TurnoCaja.create(
      {
        cuenta_id: cuenta.id,
        fecha_apertura: fechaApertura,
        usuario_apertura: actorId,
        saldo_inicial: moneyString(saldoActual),
        estado: "ABIERTO",
      },
      { transaction }
    );
  });

  return mapTurnoCaja(turno);
};

exports.cerrarTurnoCaja = async (currentUser, cuentaIdRaw, payload = {}) => {
  const cuentaId = asPositiveInteger(cuentaIdRaw, "cuenta_id");
  const actorId = getActorId(currentUser);
  if (!actorId) throw badRequest("usuario_cierre es obligatorio");

  const saldoFinalReal = asNonNegativeMoney(payload.saldo_final_real, "saldo_final_real");
  const observacionCierre = normalizeText(payload.observacion_cierre ?? payload.observaciones);

  const turno = await sequelize.transaction(async (transaction) => {
    const cuenta = await loadCuentaById(cuentaId, transaction, { lock: true });
    await ensureCuentaActiva(cuenta);
    if (cuenta.tipo !== "CAJA") {
      throw badRequest("Solo las cuentas tipo CAJA pueden cerrar turno");
    }

    const turnoAbierto = await models.TurnoCaja.findOne({
      where: { cuenta_id: cuenta.id, estado: "ABIERTO" },
      transaction,
      lock: transaction.LOCK.UPDATE,
      order: [["id", "DESC"]],
    });
    if (!turnoAbierto) {
      throw conflict("La caja no tiene un turno abierto");
    }

    const movimientos = await models.MovimientoTesoreria.findAll({
      where: {
        cuenta_id: cuenta.id,
        created_at: { [Op.gte]: turnoAbierto.fecha_apertura },
      },
      transaction,
    });

    const neto = roundMoney(
      movimientos.reduce((acc, movimiento) => {
        const signed = movimiento.tipo === "INGRESO"
          ? Number(movimiento.monto || 0)
          : Number(movimiento.monto || 0) * -1;
        return acc + signed;
      }, 0)
    );

    const saldoFinalEsperado = roundMoney(Number(turnoAbierto.saldo_inicial || 0) + neto);
    const diferencia = roundMoney(saldoFinalReal - saldoFinalEsperado);

    turnoAbierto.fecha_cierre = new Date();
    turnoAbierto.usuario_cierre = actorId;
    turnoAbierto.saldo_final_esperado = moneyString(saldoFinalEsperado);
    turnoAbierto.saldo_final_real = moneyString(saldoFinalReal);
    turnoAbierto.diferencia = moneyString(diferencia);
    turnoAbierto.observacion_cierre = observacionCierre;
    turnoAbierto.estado = "CERRADO";
    await turnoAbierto.save({ transaction });

    return turnoAbierto;
  });

  return mapTurnoCaja(turno);
};

exports.registrarCobroVenta = async (currentUser, ventaIdRaw, payload = {}) => {
  const ventaId = asPositiveInteger(ventaIdRaw, "venta_id");
  const monto = asPositiveMoney(payload.monto, "monto");
  const metodoPago = normalizeMetodoPago(payload.metodo_pago);
  const cuentaId = asPositiveInteger(payload.cuenta_id, "cuenta_id");
  const fecha = normalizeDate(payload.fecha, { fieldName: "fecha", fallbackToday: true });
  const observaciones = normalizeText(payload.observaciones ?? payload.observacion);
  const actorId = getActorId(currentUser);

  const result = await sequelize.transaction(async (transaction) => {
    const summaryBefore = await getVentaCobroSummary(ventaId, transaction);
    await assertFincaScope(currentUser, summaryBefore.venta.finca_id, { transaction });
    if (summaryBefore.saldoPendiente <= 0) {
      throw conflict("La venta no tiene saldo pendiente por cobrar");
    }
    if (monto - summaryBefore.saldoPendiente > 0.01) {
      throw badRequest("El cobro excede el saldo pendiente de la venta");
    }

    const cuenta = await loadCuentaById(cuentaId, transaction, { lock: true });
    await ensureCuentaActiva(cuenta);
    await ensureMetodoPagoCompatible(cuenta, metodoPago);
    await ensureTurnoCajaAbierto(cuenta, transaction);

    const cobro = await models.CobroVenta.create(
      {
        venta_id: summaryBefore.venta.id,
        monto: moneyString(monto),
        metodo_pago: metodoPago,
        cuenta_id: cuenta.id,
        fecha,
        observaciones,
      },
      { transaction }
    );

    await applyCuentaDelta(cuenta, monto, transaction);

    const movimiento = await createMovimiento({
      cuentaId: cuenta.id,
      tipo: "INGRESO",
      origenTipo: "VENTA",
      origenId: summaryBefore.venta.id,
      monto,
      fecha,
      observacion: observaciones || `Cobro de venta #${summaryBefore.venta.id} (cobro #${cobro.id})`,
      transaction,
    });

    summaryBefore.venta.fecha_pago = fecha;
    summaryBefore.venta.pagado_por = actorId;
    if (observaciones) {
      summaryBefore.venta.observacion_pago = observaciones;
    }
    await summaryBefore.venta.save({ transaction });

    const totalCobrado = roundMoney(summaryBefore.totalCobrado + monto);
    return {
      cuenta,
      cobro,
      movimiento,
      venta: summaryBefore.venta,
      totalFacturado: summaryBefore.totalFacturado,
      totalCobrado,
      saldoPendiente: roundMoney(Math.max(summaryBefore.totalFacturado - totalCobrado, 0)),
    };
  });

  const cobro = await models.CobroVenta.findByPk(result.cobro.id, {
    include: [{ model: models.CuentaTesoreria, as: "cuenta" }],
  });

  return {
    cobro: mapCobroVenta(cobro),
    movimiento: mapMovimientoTesoreria(result.movimiento),
    cuenta: mapCuentaTesoreria(result.cuenta),
    venta: {
      id: Number(result.venta.id),
      numero_factura: result.venta.numero_factura,
      total_facturado: moneyString(result.totalFacturado),
      total_cobrado: moneyString(result.totalCobrado),
      saldo_pendiente_cobro: moneyString(result.saldoPendiente),
    },
  };
};

async function registrarPagoCompraInternal(currentUser, compraIdRaw, payload = {}, options = {}) {
  const compraId = asPositiveInteger(compraIdRaw, "compra_id");
  const monto = asPositiveMoney(payload.monto, "monto");
  const metodoPago = normalizeMetodoPago(payload.metodo_pago);
  const cuentaId = asPositiveInteger(payload.cuenta_id, "cuenta_id");
  const fecha = normalizeDate(payload.fecha, { fieldName: "fecha", fallbackToday: true });
  const observaciones = normalizeText(payload.observaciones ?? payload.observacion);
  const {
    transaction: externalTransaction = null,
    allowImmediatePurchaseSettlement = false,
  } = options;

  const execute = async (transaction) => {
    const summaryBefore = await getCompraPagoSummary(compraId, transaction);
    if (currentUser) {
      await assertFincaScope(currentUser, summaryBefore.compra.finca_id, { transaction });
    }
    const compraEsCredito = summaryBefore.compra.forma_pago === "CREDITO";
    const saldoPendientePago = compraEsCredito
      ? summaryBefore.saldoPendiente
      : roundMoney(Math.max(summaryBefore.total - summaryBefore.totalPagado, 0));

    if (!compraEsCredito && !allowImmediatePurchaseSettlement) {
      throw conflict("La compra no admite pagos posteriores porque no fue registrada a credito");
    }
    if (!compraEsCredito && allowImmediatePurchaseSettlement && summaryBefore.totalPagado > 0) {
      throw conflict("La compra ya tiene pagos registrados en Tesoreria");
    }
    if (saldoPendientePago <= 0) {
      throw conflict("La compra no tiene saldo pendiente por pagar");
    }
    if (monto - saldoPendientePago > 0.01) {
      throw badRequest("El pago excede el saldo pendiente de la compra");
    }

    const cuenta = await loadCuentaById(cuentaId, transaction, { lock: true });
    await ensureCuentaActiva(cuenta);
    await ensureMetodoPagoCompatible(cuenta, metodoPago);
    await ensureTurnoCajaAbierto(cuenta, transaction);
    ensureSaldoSuficiente(cuenta, monto);

    const pago = await models.PagoCompra.create(
      {
        compra_id: summaryBefore.compra.id,
        monto: moneyString(monto),
        metodo_pago: metodoPago,
        cuenta_id: cuenta.id,
        fecha,
        observaciones,
      },
      { transaction }
    );

    await applyCuentaDelta(cuenta, monto * -1, transaction);

    const movimiento = await createMovimiento({
      cuentaId: cuenta.id,
      tipo: "SALIDA",
      origenTipo: "COMPRA",
      origenId: summaryBefore.compra.id,
      monto,
      fecha,
      observacion: observaciones || `Pago de compra #${summaryBefore.compra.id} (pago #${pago.id})`,
      transaction,
    });

    const nuevoSaldoPendiente = compraEsCredito
      ? roundMoney(summaryBefore.saldoPendiente - monto)
      : 0;
    summaryBefore.compra.saldo_pendiente = moneyString(Math.max(0, nuevoSaldoPendiente));
    await summaryBefore.compra.save({ transaction });

    return {
      cuenta,
      pago,
      movimiento,
      compra: summaryBefore.compra,
      total: summaryBefore.total,
      totalPagado: roundMoney(summaryBefore.totalPagado + monto),
      saldoPendiente: Math.max(0, nuevoSaldoPendiente),
    };
  };

  const result = externalTransaction
    ? await execute(externalTransaction)
    : await sequelize.transaction(execute);

  const pago = await models.PagoCompra.findByPk(result.pago.id, {
    include: [{ model: models.CuentaTesoreria, as: "cuenta" }],
    ...(externalTransaction ? { transaction: externalTransaction } : {}),
  });

  return {
    pago: mapPagoCompra(pago),
    movimiento: mapMovimientoTesoreria(result.movimiento),
    cuenta: mapCuentaTesoreria(result.cuenta),
    compra: {
      id: Number(result.compra.id),
      numero_factura: result.compra.numero_factura || null,
      total: moneyString(result.total),
      saldo_pendiente: moneyString(result.saldoPendiente),
      total_pagado: moneyString(result.totalPagado),
    },
  };
};

exports.registrarPagoCompra = async (currentUser, compraIdRaw, payload = {}, options = {}) =>
  registrarPagoCompraInternal(currentUser, compraIdRaw, payload, options);

async function registrarPagoNominaInternal(nominaDetalleIdRaw, payload = {}, options = {}) {
  const nominaDetalleId = asPositiveInteger(nominaDetalleIdRaw, "nomina_detalle_id");
  const monto = asPositiveMoney(payload.monto, "monto");
  const metodoPago = normalizeMetodoPago(payload.metodo_pago);
  const cuentaId = asPositiveInteger(payload.cuenta_id, "cuenta_id");
  const fecha = normalizeDate(payload.fecha, { fieldName: "fecha", fallbackToday: true });
  const observaciones = normalizeText(payload.observaciones ?? payload.observacion);
  const { transaction: externalTransaction = null } = options;

  const execute = async (transaction) => {
    const summaryBefore = await getNominaPagoSummary(nominaDetalleId, transaction);
    if (summaryBefore.saldoPendiente <= 0) {
      throw conflict("El detalle de nomina no tiene saldo pendiente por pagar");
    }
    if (monto - summaryBefore.saldoPendiente > 0.01) {
      throw badRequest("El pago excede el saldo pendiente de la nomina");
    }

    const cuenta = await loadCuentaById(cuentaId, transaction, { lock: true });
    await ensureCuentaActiva(cuenta);
    await ensureMetodoPagoCompatible(cuenta, metodoPago);
    await ensureTurnoCajaAbierto(cuenta, transaction);
    ensureSaldoSuficiente(cuenta, monto);

    const pago = await models.PagoNomina.create(
      {
        nomina_detalle_id: summaryBefore.detalle.id,
        monto: moneyString(monto),
        metodo_pago: metodoPago,
        cuenta_id: cuenta.id,
        fecha,
        observaciones,
      },
      { transaction }
    );

    await applyCuentaDelta(cuenta, monto * -1, transaction);

    const movimiento = await createMovimiento({
      cuentaId: cuenta.id,
      tipo: "SALIDA",
      origenTipo: "NOMINA",
      origenId: summaryBefore.detalle.id,
      monto,
      fecha,
      observacion: observaciones || `Pago de nomina #${summaryBefore.detalle.id} (pago #${pago.id})`,
      transaction,
    });

    const totalPagado = roundMoney(summaryBefore.totalPagado + monto);
    const saldoPendiente = roundMoney(Math.max(summaryBefore.montoTotal - totalPagado, 0));

    return {
      cuenta,
      pago,
      movimiento,
      detalle: summaryBefore.detalle,
      montoTotal: summaryBefore.montoTotal,
      totalPagado,
      saldoPendiente,
    };
  };

  const result = externalTransaction
    ? await execute(externalTransaction)
    : await sequelize.transaction(execute);

  const pago = await models.PagoNomina.findByPk(result.pago.id, {
    include: [{ model: models.CuentaTesoreria, as: "cuenta" }],
    ...(externalTransaction ? { transaction: externalTransaction } : {}),
  });

  return {
    pago: mapPagoNomina(pago),
    movimiento: mapMovimientoTesoreria(result.movimiento),
    cuenta: mapCuentaTesoreria(result.cuenta),
    nomina: {
      nomina_detalle_id: Number(result.detalle.id),
      nomina_id: Number(result.detalle.nomina_id),
      total_neto: moneyString(result.montoTotal),
      monto_total: moneyString(result.montoTotal),
      total_pagado: moneyString(result.totalPagado),
      saldo_pendiente: moneyString(result.saldoPendiente),
    },
  };
}

exports.registrarPagoNominaOperacion = registrarPagoNominaInternal;
exports.registrarPagoNomina = async (_currentUser, nominaDetalleIdRaw, payload = {}, options = {}) =>
  registrarPagoNominaInternal(nominaDetalleIdRaw, payload, options);

exports.registrarTransferencia = async (_currentUser, payload = {}) => {
  const cuentaOrigenId = asPositiveInteger(payload.cuenta_origen_id, "cuenta_origen_id");
  const cuentaDestinoId = asPositiveInteger(payload.cuenta_destino_id, "cuenta_destino_id");
  if (cuentaOrigenId === cuentaDestinoId) {
    throw badRequest("La cuenta origen y destino no pueden ser la misma");
  }

  const monto = asPositiveMoney(payload.monto, "monto");
  const fecha = normalizeDate(payload.fecha, { fieldName: "fecha", fallbackToday: true });
  const observacion = normalizeText(payload.observacion ?? payload.observaciones);

  const result = await sequelize.transaction(async (transaction) => {
    const idsOrdenados = [cuentaOrigenId, cuentaDestinoId].sort((a, b) => a - b);
    const cuentas = await Promise.all(idsOrdenados.map((id) => loadCuentaById(id, transaction, { lock: true })));
    const cuentaOrigen = cuentas.find((row) => Number(row.id) === cuentaOrigenId);
    const cuentaDestino = cuentas.find((row) => Number(row.id) === cuentaDestinoId);

    await ensureCuentaActiva(cuentaOrigen);
    await ensureCuentaActiva(cuentaDestino);
    await ensureTurnoCajaAbierto(cuentaOrigen, transaction);
    await ensureTurnoCajaAbierto(cuentaDestino, transaction);
    ensureSaldoSuficiente(cuentaOrigen, monto);

    const transferenciaId = randomUUID();
    const observacionBase = observacion || `Transferencia ${cuentaOrigen.nombre} -> ${cuentaDestino.nombre}`;

    await applyCuentaDelta(cuentaOrigen, monto * -1, transaction);
    await applyCuentaDelta(cuentaDestino, monto, transaction);

    const salida = await createMovimiento({
      cuentaId: cuentaOrigen.id,
      tipo: "SALIDA",
      origenTipo: "TRANSFERENCIA",
      origenId: cuentaDestino.id,
      monto,
      fecha,
      observacion: observacionBase,
      transferenciaId,
      transaction,
    });
    const ingreso = await createMovimiento({
      cuentaId: cuentaDestino.id,
      tipo: "INGRESO",
      origenTipo: "TRANSFERENCIA",
      origenId: cuentaOrigen.id,
      monto,
      fecha,
      observacion: observacionBase,
      transferenciaId,
      transaction,
    });

    return { transferenciaId, cuentaOrigen, cuentaDestino, salida, ingreso };
  });

  const [salida, ingreso] = await Promise.all([
    models.MovimientoTesoreria.findByPk(result.salida.id, {
      include: [{ model: models.CuentaTesoreria, as: "cuenta" }],
    }),
    models.MovimientoTesoreria.findByPk(result.ingreso.id, {
      include: [{ model: models.CuentaTesoreria, as: "cuenta" }],
    }),
  ]);

  return {
    transferencia_id: result.transferenciaId,
    cuenta_origen: mapCuentaTesoreria(result.cuentaOrigen),
    cuenta_destino: mapCuentaTesoreria(result.cuentaDestino),
    salida: mapMovimientoTesoreria(salida),
    ingreso: mapMovimientoTesoreria(ingreso),
  };
};

exports.registrarAjusteTesoreria = async (_currentUser, payload = {}) => {
  const cuentaId = asPositiveInteger(payload.cuenta_id, "cuenta_id");
  const tipo = normalizeTipoMovimiento(payload.tipo);
  const monto = asPositiveMoney(payload.monto, "monto");
  const fecha = normalizeDate(payload.fecha, { fieldName: "fecha", fallbackToday: true });
  const observacion = normalizeText(payload.observacion ?? payload.observaciones);
  if (!observacion) {
    throw badRequest("observacion es obligatoria para registrar un ajuste");
  }

  const result = await sequelize.transaction(async (transaction) => {
    const cuenta = await loadCuentaById(cuentaId, transaction, { lock: true });
    await ensureCuentaActiva(cuenta);
    await ensureTurnoCajaAbierto(cuenta, transaction);
    if (tipo === "SALIDA") {
      ensureSaldoSuficiente(cuenta, monto);
    }

    await applyCuentaDelta(cuenta, tipo === "INGRESO" ? monto : monto * -1, transaction);

    const movimiento = await createMovimiento({
      cuentaId: cuenta.id,
      tipo,
      origenTipo: "AJUSTE",
      monto,
      fecha,
      observacion,
      transaction,
    });

    return { cuenta, movimiento };
  });

  const movimiento = await models.MovimientoTesoreria.findByPk(result.movimiento.id, {
    include: [{ model: models.CuentaTesoreria, as: "cuenta" }],
  });

  return {
    cuenta: mapCuentaTesoreria(result.cuenta),
    movimiento: mapMovimientoTesoreria(movimiento),
  };
};

exports.obtenerCobrosVenta = async (ventaIdRaw) => {
  const ventaId = asPositiveInteger(ventaIdRaw, "venta_id");
  const summary = await getVentaCobroSummary(ventaId);
  const cobros = await loadCobrosVenta(ventaId);
  const totalCobrado = sumMapped(cobros, "monto");

  return {
    venta: {
      id: Number(summary.venta.id),
      numero_factura: summary.venta.numero_factura,
      total_facturado: moneyString(summary.totalFacturado),
      total_cobrado: moneyString(totalCobrado),
      saldo_pendiente_cobro: moneyString(Math.max(summary.totalFacturado - totalCobrado, 0)),
    },
    cobros: cobros.map(mapCobroVenta),
  };
};

exports.obtenerPagosCompra = async (compraIdRaw) => {
  const compraId = asPositiveInteger(compraIdRaw, "compra_id");
  const summary = await getCompraPagoSummary(compraId);
  const pagos = await loadPagosCompra(compraId);
  const totalPagado = sumMapped(pagos, "monto");

  return {
    compra: {
      id: Number(summary.compra.id),
      numero_factura: summary.compra.numero_factura || null,
      total: moneyString(summary.compra.total),
      saldo_pendiente: moneyString(summary.compra.saldo_pendiente),
      total_pagado: moneyString(totalPagado),
    },
    pagos: pagos.map(mapPagoCompra),
  };
};

exports.obtenerPagosNomina = async (nominaDetalleIdRaw) => {
  const nominaDetalleId = asPositiveInteger(nominaDetalleIdRaw, "nomina_detalle_id");
  const summary = await getNominaPagoSummary(nominaDetalleId);
  const pagos = await loadPagosNomina(nominaDetalleId);
  const totalPagado = sumMapped(pagos, "monto");

  return {
    nomina: {
      nomina_detalle_id: Number(summary.detalle.id),
      nomina_id: Number(summary.detalle.nomina_id),
      total_neto: moneyString(summary.montoTotal),
      monto_total: moneyString(summary.montoTotal),
      total_pagado: moneyString(totalPagado),
      saldo_pendiente: moneyString(Math.max(summary.montoTotal - totalPagado, 0)),
    },
    pagos: pagos.map(mapPagoNomina),
  };
};

exports.constants = {
  TIPOS_CUENTA,
  ESTADOS_CUENTA,
  TIPOS_MOVIMIENTO,
  ORIGENES_MOVIMIENTO,
  METODOS_PAGO,
};
