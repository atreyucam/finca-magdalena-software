const { getISOWeek } = require("../../utils/week");

const NOMINA_ESTADOS = Object.freeze(["BORRADOR", "APROBADA", "PAGADA", "ANULADA"]);
const NOMINA_DETALLE_ESTADOS = Object.freeze(["PENDIENTE", "APROBADO", "PAGADO"]);
const METODOS_PAGO_NOMINA = Object.freeze(["EFECTIVO", "TRANSFERENCIA"]);
const CRITERIO_ACTIVIDAD_VALIDA_NOMINA = Object.freeze({
  estado_tarea: "Verificada",
  estado_evento: "Verificada",
  rol_asignacion: "Ejecutor",
  fuente: "TAREAS_VERIFICADAS",
});

function buildError(message, status, code) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function badRequest(message = "Solicitud invalida") {
  return buildError(message, 400, "BAD_REQUEST");
}

function notFound(message = "No encontrado") {
  return buildError(message, 404, "NOT_FOUND");
}

function conflict(message = "Conflicto de datos") {
  return buildError(message, 409, "CONFLICT");
}

function normalizeText(value) {
  const text = String(value ?? "").trim();
  return text || null;
}

function roundMoney(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

function moneyString(value) {
  return roundMoney(value).toFixed(2);
}

function asPositiveInteger(value, fieldName) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw badRequest(`${fieldName} debe ser un entero positivo`);
  }
  return parsed;
}

function asNonNegativeMoney(value, fieldName, { allowNull = false } = {}) {
  if (value == null || value === "") {
    if (allowNull) return null;
    throw badRequest(`${fieldName} es obligatorio`);
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw badRequest(`${fieldName} debe ser mayor o igual a 0`);
  }
  return roundMoney(parsed);
}

function asPositiveMoney(value, fieldName) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw badRequest(`${fieldName} debe ser mayor a 0`);
  }
  return roundMoney(parsed);
}

function parseDateOnly(value, fieldName) {
  const normalized = normalizeText(value);
  if (!normalized) throw badRequest(`${fieldName} es obligatoria`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    throw badRequest(`${fieldName} debe tener formato YYYY-MM-DD`);
  }

  const date = new Date(`${normalized}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) {
    throw badRequest(`${fieldName} invalida`);
  }
  return normalized;
}

function parseWeeklyRange({ fecha_inicio, fecha_fin, semana_iso }) {
  const start = parseDateOnly(fecha_inicio, "fecha_inicio");
  const end = parseDateOnly(fecha_fin, "fecha_fin");

  const startDate = new Date(`${start}T00:00:00.000Z`);
  const endDate = new Date(`${end}T00:00:00.000Z`);

  if (startDate.getTime() > endDate.getTime()) {
    throw badRequest("fecha_fin debe ser mayor o igual a fecha_inicio");
  }

  const diffDays = Math.round((endDate.getTime() - startDate.getTime()) / 86400000);
  const totalDias = diffDays + 1;
  if (totalDias < 1 || totalDias > 7) {
    throw badRequest("La nomina debe cubrir un rango valido entre 1 y 7 dias");
  }

  const derivedIso = getISOWeek(start);
  if (semana_iso && String(semana_iso).trim() !== derivedIso) {
    throw badRequest("semana_iso no coincide con el rango semanal enviado");
  }

  const warnings = [];
  const esSemanaCalendarioCompleta = startDate.getUTCDay() === 1 && endDate.getUTCDay() === 0 && totalDias === 7;
  if (!esSemanaCalendarioCompleta) {
    warnings.push("El rango no cubre una semana calendario completa de lunes a domingo");
  }

  return {
    fecha_inicio: start,
    fecha_fin: end,
    semana_iso: derivedIso,
    total_dias: totalDias,
    es_semana_calendario_completa: esSemanaCalendarioCompleta,
    warnings,
  };
}

function esActividadValidaParaNomina({ tarea, eventoEstado, asignacion } = {}) {
  return (
    String(tarea?.estado || "").trim() === CRITERIO_ACTIVIDAD_VALIDA_NOMINA.estado_tarea
    && String(eventoEstado?.estado || "").trim() === CRITERIO_ACTIVIDAD_VALIDA_NOMINA.estado_evento
    && String(asignacion?.rol_en_tarea || "").trim() === CRITERIO_ACTIVIDAD_VALIDA_NOMINA.rol_asignacion
  );
}

function buildActividadValidaNominaQuery({ fecha_inicio, fecha_fin }) {
  return {
    tareaWhere: { estado: CRITERIO_ACTIVIDAD_VALIDA_NOMINA.estado_tarea },
    tareaEstadoEstado: CRITERIO_ACTIVIDAD_VALIDA_NOMINA.estado_evento,
    tareaEstadoFechaDesde: new Date(`${fecha_inicio}T00:00:00.000Z`),
    tareaEstadoFechaHasta: new Date(endOfDay(fecha_fin)),
    asignacionWhere: { rol_en_tarea: CRITERIO_ACTIVIDAD_VALIDA_NOMINA.rol_asignacion },
  };
}

function computeTotalNeto({ monto_definido, bonificaciones = 0, descuentos = 0 }) {
  return roundMoney(Number(monto_definido || 0) + Number(bonificaciones || 0) - Number(descuentos || 0));
}

function getActorId(currentUser) {
  if (!currentUser) return null;
  if (typeof currentUser === "object") {
    return Number(currentUser.sub ?? currentUser.id ?? currentUser.usuario_id ?? 0) || null;
  }
  return Number(currentUser) || null;
}

function endOfDay(dateOnly) {
  return `${dateOnly}T23:59:59.999Z`;
}

function buildPagoMethodsSummary(pagos = []) {
  const summary = new Map();
  for (const pago of pagos) {
    const key = pago.metodo_pago || "SIN_METODO";
    const current = summary.get(key) || { metodo_pago: key, total: 0, count: 0 };
    current.total += Number(pago.monto || 0);
    current.count += 1;
    summary.set(key, current);
  }
  return Array.from(summary.values()).map((row) => ({
    metodo_pago: row.metodo_pago,
    total: roundMoney(row.total),
    count: row.count,
  }));
}

module.exports = {
  NOMINA_ESTADOS,
  NOMINA_DETALLE_ESTADOS,
  METODOS_PAGO_NOMINA,
  CRITERIO_ACTIVIDAD_VALIDA_NOMINA,
  badRequest,
  notFound,
  conflict,
  normalizeText,
  roundMoney,
  moneyString,
  asPositiveInteger,
  asNonNegativeMoney,
  asPositiveMoney,
  parseDateOnly,
  parseWeeklyRange,
  esActividadValidaParaNomina,
  buildActividadValidaNominaQuery,
  computeTotalNeto,
  getActorId,
  endOfDay,
  buildPagoMethodsSummary,
};
