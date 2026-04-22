const { Op } = require("sequelize");
const { models } = require("../../db");

function badRequest(message = "Solicitud invalida") {
  const error = new Error(message);
  error.status = 400;
  error.code = "BAD_REQUEST";
  return error;
}

function forbidden(message = "No autorizado para esta finca") {
  const error = new Error(message);
  error.status = 403;
  error.code = "FORBIDDEN";
  return error;
}

function conflict(message = "Conflicto de dominio") {
  const error = new Error(message);
  error.status = 409;
  error.code = "CONFLICT";
  return error;
}

function notFound(message = "No encontrado") {
  const error = new Error(message);
  error.status = 404;
  error.code = "NOT_FOUND";
  return error;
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

function toPositiveInteger(value, fieldName = "id") {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw badRequest(`${fieldName} debe ser un entero positivo`);
  }
  return parsed;
}

async function loadFincaById(fincaId, options = {}) {
  const id = toPositiveInteger(fincaId, "finca_id");
  const finca = await models.Finca.findByPk(id, {
    transaction: options.transaction,
    lock: options.lock ? options.transaction?.LOCK?.UPDATE : undefined,
  });
  if (!finca) throw notFound("Finca no encontrada");
  return finca;
}

async function listScopedFincaIds(currentUser, options = {}) {
  const actorId = getActorId(currentUser);
  if (!actorId) return [];

  const rows = await models.UsuarioFinca.findAll({
    where: {
      usuario_id: actorId,
      ...(options.includeInactiveMembership ? {} : { estado: "ACTIVA" }),
    },
    attributes: ["finca_id"],
    transaction: options.transaction,
  });

  return [...new Set(rows.map((row) => Number(row.finca_id)).filter((id) => id > 0))];
}

async function usuarioTieneAccesoAFinca(currentUser, fincaId, options = {}) {
  const actorId = getActorId(currentUser);
  if (!actorId) return true;

  const scopedIds = await listScopedFincaIds(currentUser, options);
  return scopedIds.includes(Number(fincaId));
}

async function assertFincaScope(currentUser, fincaId, options = {}) {
  const actorId = getActorId(currentUser);
  if (!actorId) return await loadFincaById(fincaId, options);

  const allowed = await usuarioTieneAccesoAFinca(currentUser, fincaId, options);
  if (!allowed) {
    throw forbidden(options.message || "El usuario no tiene acceso a la finca solicitada");
  }

  return await loadFincaById(fincaId, options);
}

async function assertFincaOperable(fincaId, options = {}) {
  const finca = await loadFincaById(fincaId, options);
  if (finca.estado !== "Activo") {
    throw conflict(options.message || `La finca ${finca.nombre} esta inactiva y no admite nuevas operaciones`);
  }
  return finca;
}

async function assertCurrentUserCanOperateFinca(currentUser, fincaId, options = {}) {
  await assertFincaScope(currentUser, fincaId, {
    ...options,
    message: options.scopeMessage || "El usuario no tiene alcance sobre esta finca",
  });
  return await assertFincaOperable(fincaId, options);
}

async function loadLoteById(loteId, options = {}) {
  const id = toPositiveInteger(loteId, "lote_id");
  const lote = await models.Lote.findByPk(id, {
    include: options.includeFinca
      ? [{ model: models.Finca, as: "finca", attributes: ["id", "nombre", "estado"] }]
      : [],
    transaction: options.transaction,
    lock: options.lock ? options.transaction?.LOCK?.UPDATE : undefined,
  });
  if (!lote) throw notFound("Lote no encontrado");
  return lote;
}

async function assertLoteOperable(loteId, options = {}) {
  const lote = await loadLoteById(loteId, { ...options, includeFinca: true });
  if (lote.estado !== "Activo") {
    throw conflict(options.message || `El lote ${lote.nombre} esta inactivo y no admite nuevas operaciones`);
  }
  await assertFincaOperable(lote.finca_id, options);
  return lote;
}

async function assertCurrentUserCanOperateLote(currentUser, loteId, options = {}) {
  const lote = await loadLoteById(loteId, { ...options, includeFinca: true });
  await assertFincaScope(currentUser, lote.finca_id, {
    ...options,
    message: options.scopeMessage || "El usuario no tiene alcance sobre la finca del lote",
  });
  if (options.requireActive !== false) {
    if (lote.estado !== "Activo") {
      throw conflict(options.message || `El lote ${lote.nombre} esta inactivo y no admite nuevas operaciones`);
    }
    await assertFincaOperable(lote.finca_id, options);
  }
  return lote;
}

async function assertUsersHaveScopeToFinca(userIds = [], fincaId, options = {}) {
  const sanitizedIds = [...new Set((userIds || []).map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))];
  if (!sanitizedIds.length) return [];

  const rows = await models.UsuarioFinca.findAll({
    where: {
      usuario_id: { [Op.in]: sanitizedIds },
      finca_id: Number(fincaId),
      estado: "ACTIVA",
    },
    attributes: ["usuario_id"],
    transaction: options.transaction,
  });

  const scopedIds = new Set(rows.map((row) => Number(row.usuario_id)));
  const missing = sanitizedIds.filter((id) => !scopedIds.has(Number(id)));
  if (missing.length > 0) {
    throw forbidden(
      options.message || `Hay usuarios sin alcance activo sobre la finca ${fincaId}: ${missing.join(", ")}`
    );
  }

  return sanitizedIds;
}

async function syncUsuarioFincas(usuarioId, fincaIds = [], options = {}) {
  const actorId = getActorId(options.currentUser);
  const userId = toPositiveInteger(usuarioId, "usuario_id");
  const sanitizedIds = [...new Set((fincaIds || []).map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))];

  if (sanitizedIds.length > 0) {
    const existentes = await models.Finca.findAll({
      where: { id: { [Op.in]: sanitizedIds } },
      attributes: ["id"],
      transaction: options.transaction,
    });
    if (existentes.length !== sanitizedIds.length) {
      throw badRequest("Una o mas fincas no existen");
    }
  }

  const actuales = await models.UsuarioFinca.findAll({
    where: { usuario_id: userId },
    transaction: options.transaction,
    lock: options.lock ? options.transaction?.LOCK?.UPDATE : undefined,
  });

  const byFinca = new Map(actuales.map((row) => [Number(row.finca_id), row]));
  const desired = new Set(sanitizedIds);

  for (const fincaId of sanitizedIds) {
    const actual = byFinca.get(Number(fincaId));
    if (!actual) {
      await models.UsuarioFinca.create(
        {
          usuario_id: userId,
          finca_id: fincaId,
          estado: "ACTIVA",
        },
        { transaction: options.transaction }
      );
      continue;
    }

    if (actual.estado !== "ACTIVA") {
      actual.estado = "ACTIVA";
      await actual.save({ transaction: options.transaction });
    }
  }

  for (const actual of actuales) {
    if (!desired.has(Number(actual.finca_id)) && actual.estado !== "INACTIVA") {
      actual.estado = "INACTIVA";
      await actual.save({ transaction: options.transaction });
    }
  }

  return models.UsuarioFinca.findAll({
    where: { usuario_id: userId },
    include: [{ model: models.Finca, as: "finca", attributes: ["id", "nombre", "estado"] }],
    order: [["finca_id", "ASC"]],
    transaction: options.transaction,
  });
}

async function assignUsuarioToFinca(usuarioId, fincaId, options = {}) {
  const userId = toPositiveInteger(usuarioId, "usuario_id");
  const normalizedFincaId = toPositiveInteger(fincaId, "finca_id");
  await loadFincaById(normalizedFincaId, options);

  const [assignment, created] = await models.UsuarioFinca.findOrCreate({
    where: { usuario_id: userId, finca_id: normalizedFincaId },
    defaults: { estado: "ACTIVA" },
    transaction: options.transaction,
  });

  if (!created && assignment.estado === "ACTIVA") {
    throw conflict("La relacion usuario-finca ya existe activa");
  }

  if (assignment.estado !== "ACTIVA") {
    assignment.estado = "ACTIVA";
    await assignment.save({ transaction: options.transaction });
  }

  return assignment;
}

function filterToScopedFincaIds(allIds = [], scopedIds = []) {
  if (!Array.isArray(scopedIds) || scopedIds.length === 0) return [];
  const allowed = new Set(scopedIds.map((id) => Number(id)));
  return [...new Set((allIds || []).map((id) => Number(id)).filter((id) => allowed.has(id)))];
}

module.exports = {
  assignUsuarioToFinca,
  assertCurrentUserCanOperateFinca,
  assertCurrentUserCanOperateLote,
  assertFincaOperable,
  assertFincaScope,
  assertLoteOperable,
  assertUsersHaveScopeToFinca,
  badRequest,
  conflict,
  filterToScopedFincaIds,
  forbidden,
  getActorId,
  isActorLike,
  listScopedFincaIds,
  loadFincaById,
  loadLoteById,
  syncUsuarioFincas,
  toPositiveInteger,
  usuarioTieneAccesoAFinca,
};
