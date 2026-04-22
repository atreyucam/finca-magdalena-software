const { Op } = require("sequelize");
const { models, sequelize } = require("../../db");
const { hashPassword } = require("../../utils/crypto");
const { getISOWeek, getRangeFromISO } = require("../../utils/week");
const { listScopedFincaIds, syncUsuarioFincas, forbidden, badRequest } = require("../fincas/fincaScope.service");

function conflict(message = "Conflicto de datos") {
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

function normalizeText(value) {
  const text = String(value ?? "").trim();
  return text || null;
}

function normalizeTipo(value, fallback = "Fijo") {
  const tipo = String(value ?? fallback).trim();
  if (!["Fijo", "Esporadico"].includes(tipo)) {
    throw badRequest("tipo inválido");
  }
  return tipo;
}

function normalizeEstado(value, fallback = "Activo") {
  const estado = String(value ?? fallback).trim();
  if (!["Activo", "Inactivo", "Bloqueado"].includes(estado)) {
    throw badRequest("estado inválido");
  }
  return estado;
}

function normalizeFincaIds(raw) {
  if (raw == null) return null;
  if (!Array.isArray(raw)) throw badRequest("finca_ids debe ser un arreglo");

  const ids = [...new Set(raw.map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0))];
  if (ids.length !== raw.length) {
    throw badRequest("finca_ids contiene valores inválidos o repetidos");
  }
  return ids;
}

async function resolveScopedCreationFincas(currentUser, requestedFincaIds) {
  if (requestedFincaIds?.length) {
    return requestedFincaIds;
  }

  const scopedIds = await listScopedFincaIds(currentUser);
  if (scopedIds.length === 1) {
    return scopedIds;
  }

  throw badRequest("Debe asignar al menos una finca al usuario");
}

async function loadRoleByName(roleName) {
  const role = await models.Role.findOne({ where: { nombre: roleName } });
  if (!role) throw badRequest("Rol inválido");
  return role;
}

async function loadRoleById(roleId) {
  const role = await models.Role.findByPk(roleId);
  if (!role) throw badRequest("Rol inválido");
  return role;
}

function ensureTecnicoCanManageTarget(currentUser, targetRoleName, action = "gestionar") {
  if (currentUser?.role === "Tecnico" && targetRoleName === "Propietario") {
    throw forbidden(`El técnico no puede ${action} usuarios Propietario`);
  }
}

function ensureTecnicoCanAssignRole(currentUser, roleName) {
  if (currentUser?.role === "Tecnico" && roleName !== "Trabajador") {
    throw forbidden("El técnico solo puede asignar rol Trabajador");
  }
}

function ensureProtectedUserCanMutate(targetUser, changes = {}) {
  if (!targetUser?.protegido) return;

  if ("estado" in changes) {
    const estado = normalizeEstado(changes.estado, targetUser.estado);
    if (["Inactivo", "Bloqueado"].includes(estado)) {
      throw forbidden("Usuario protegido: no puedes inactivarlo o bloquearlo");
    }
  }

  if ("role" in changes || "tipo" in changes) {
    throw forbidden("Usuario protegido: no puedes cambiar su rol o tipo");
  }
}

function buildSemanticSnapshot({ currentUser, payload, roleName, passwordHashOverride }) {
  const tipo = normalizeTipo(payload.tipo ?? currentUser?.tipo ?? "Fijo");
  const estado = normalizeEstado(payload.estado ?? currentUser?.estado ?? "Activo");
  const email = Object.prototype.hasOwnProperty.call(payload, "email")
    ? normalizeText(payload.email)
    : normalizeText(currentUser?.email);
  const passwordHash = passwordHashOverride !== undefined
    ? passwordHashOverride
    : currentUser?.password_hash ?? null;

  const snapshot = {
    tipo,
    estado,
    roleName,
    email,
    passwordHash: passwordHash || null,
    requiereLogin: tipo === "Fijo",
    esRecursoLaboralSinAcceso: tipo === "Esporadico",
  };

  if (snapshot.esRecursoLaboralSinAcceso && snapshot.roleName !== "Trabajador") {
    throw badRequest("Los usuarios esporádicos solo pueden tener rol Trabajador");
  }

  if (snapshot.requiereLogin) {
    if (!snapshot.email) throw badRequest("El personal fijo requiere email");
    if (!snapshot.passwordHash) throw badRequest("El personal fijo requiere contraseña");
  } else {
    snapshot.email = null;
    snapshot.passwordHash = null;
  }

  if (snapshot.estado === "Activo" && !snapshot.roleName) {
    throw badRequest("Rol inválido");
  }

  return snapshot;
}

function buildUserResponse(usuario) {
  return {
    id: Number(usuario.id),
    cedula: usuario.cedula,
    nombres: usuario.nombres,
    apellidos: usuario.apellidos,
    email: usuario.email,
    telefono: usuario.telefono,
    direccion: usuario.direccion,
    fecha_ingreso: usuario.fecha_ingreso,
    estado: usuario.estado,
    tipo: usuario.tipo,
    role: usuario.Role?.nombre || null,
    protegido: Boolean(usuario.protegido),
    finca_ids: (usuario.fincaAssignments || [])
      .filter((assignment) => assignment.estado === "ACTIVA")
      .map((assignment) => Number(assignment.finca_id)),
    fincas: (usuario.fincaAssignments || []).map((assignment) => ({
      id: Number(assignment.finca_id),
      nombre: assignment.finca?.nombre || null,
      estado: assignment.finca?.estado || null,
      relacion_estado: assignment.estado,
    })),
    autenticable: usuario.tipo === "Fijo" && Boolean(usuario.email) && Boolean(usuario.password_hash),
  };
}

async function loadUsuarioById(id, options = {}) {
  const userId = Number(id);
  if (!Number.isInteger(userId) || userId <= 0) throw badRequest("ID inválido");

  return models.Usuario.findByPk(userId, {
    include: [
      { model: models.Role },
      {
        model: models.UsuarioFinca,
        as: "fincaAssignments",
        required: false,
        include: [{ model: models.Finca, as: "finca", attributes: ["id", "nombre", "estado"] }],
      },
    ],
    transaction: options.transaction,
    lock: options.lock ? options.transaction?.LOCK?.UPDATE : undefined,
  });
}

async function assertActorCanViewUser(currentUser, usuario) {
  if (!usuario) throw notFound("Usuario no encontrado");

  const actorFincas = await listScopedFincaIds(currentUser);
  if (!actorFincas.length) {
    throw forbidden("El usuario actual no tiene alcance sobre ninguna finca");
  }

  const targetFincas = new Set(
    (usuario.fincaAssignments || [])
      .filter((assignment) => assignment.estado === "ACTIVA")
      .map((assignment) => Number(assignment.finca_id))
  );
  if (actorFincas.some((fincaId) => targetFincas.has(Number(fincaId)))) {
    return;
  }

  throw forbidden("El usuario no comparte ninguna finca autorizada con el actor");
}

exports.crearUsuario = async (currentUser, data = {}) => {
  const roleName = normalizeText(data.role);
  if (!normalizeText(data.cedula) || !normalizeText(data.nombres) || !normalizeText(data.apellidos) || !roleName) {
    throw badRequest("Faltan campos obligatorios: cedula, nombres, apellidos o role");
  }

  ensureTecnicoCanAssignRole(currentUser, roleName);

  const requestedFincaIds = normalizeFincaIds(data.finca_ids ?? data.fincas_ids ?? data.fincas);
  const fincaIds = await resolveScopedCreationFincas(currentUser, requestedFincaIds);
  const role = await loadRoleByName(roleName);
  const passwordHash = data.password ? await hashPassword(data.password) : null;
  const semantic = buildSemanticSnapshot({
    currentUser: null,
    payload: data,
    roleName: role.nombre,
    passwordHashOverride: passwordHash,
  });

  try {
    const created = await sequelize.transaction(async (transaction) => {
      const usuario = await models.Usuario.create(
        {
          cedula: normalizeText(data.cedula),
          nombres: normalizeText(data.nombres),
          apellidos: normalizeText(data.apellidos),
          email: semantic.email,
          telefono: normalizeText(data.telefono),
          direccion: normalizeText(data.direccion),
          fecha_ingreso: data.fecha_ingreso || null,
          estado: semantic.estado,
          password_hash: semantic.passwordHash,
          role_id: role.id,
          tipo: semantic.tipo,
        },
        { transaction }
      );

      await syncUsuarioFincas(usuario.id, fincaIds, {
        transaction,
        lock: true,
        currentUser,
      });

      return loadUsuarioById(usuario.id, { transaction });
    });

    return buildUserResponse(created);
  } catch (error) {
    if (error?.name === "SequelizeUniqueConstraintError") {
      throw conflict("La cédula o el email ya existen en el sistema");
    }
    throw error;
  }
};

exports.listarUsuarios = async (currentUser, { q, estado, role, tipo, finca_id, page = 1, pageSize = 20 } = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safePageSize = Math.min(100, Math.max(1, Number(pageSize) || 20));
  const offset = (safePage - 1) * safePageSize;
  const where = {};

  if (estado) where.estado = normalizeEstado(estado);
  if (tipo) where.tipo = normalizeTipo(tipo);
  if (role) where["$Role.nombre$"] = String(role).trim();

  if (q) {
    where[Op.or] = [
      { nombres: { [Op.iLike]: `%${q}%` } },
      { apellidos: { [Op.iLike]: `%${q}%` } },
      { cedula: { [Op.iLike]: `%${q}%` } },
      { email: { [Op.iLike]: `%${q}%` } },
    ];
  }

  const actorScopedFincas = await listScopedFincaIds(currentUser);
  if (!actorScopedFincas.length) {
    return {
      page: safePage,
      pageSize: safePageSize,
      totalItems: 0,
      totalPages: 1,
      data: [],
    };
  }

  const requestedFincaId = finca_id ? Number(finca_id) : null;
  if (requestedFincaId && !actorScopedFincas.includes(requestedFincaId)) {
    throw forbidden("No puedes consultar usuarios fuera de tus fincas autorizadas");
  }

  const targetScopedFincas = requestedFincaId ? [requestedFincaId] : actorScopedFincas;
  const includeAssignments = {
    model: models.UsuarioFinca,
    as: "fincaAssignments",
    required: targetScopedFincas.length > 0,
    where: targetScopedFincas.length
      ? {
          finca_id: { [Op.in]: targetScopedFincas },
          estado: "ACTIVA",
        }
      : undefined,
    include: [{ model: models.Finca, as: "finca", attributes: ["id", "nombre", "estado"] }],
  };

  const { rows, count } = await models.Usuario.findAndCountAll({
    where,
    include: [{ model: models.Role }, includeAssignments],
    distinct: true,
    order: [["id", "DESC"]],
    limit: safePageSize,
    offset,
  });

  return {
    page: safePage,
    pageSize: safePageSize,
    totalItems: count,
    totalPages: Math.max(1, Math.ceil(count / safePageSize)),
    data: rows.map(buildUserResponse),
  };
};

exports.obtenerUsuario = async (currentUser, id) => {
  const usuario = await loadUsuarioById(id);
  if (!usuario) return null;
  await assertActorCanViewUser(currentUser, usuario);
  return buildUserResponse(usuario);
};

exports.editarUsuario = async (currentUser, id, data = {}) => {
  const usuarioActual = await loadUsuarioById(id);
  if (!usuarioActual) throw notFound("Usuario no encontrado");

  ensureTecnicoCanManageTarget(currentUser, usuarioActual.Role?.nombre, "editar");
  ensureProtectedUserCanMutate(usuarioActual, data);

  const nextRoleName = Object.prototype.hasOwnProperty.call(data, "role")
    ? normalizeText(data.role)
    : usuarioActual.Role?.nombre;
  if (!nextRoleName) throw badRequest("Rol inválido");

  ensureTecnicoCanAssignRole(currentUser, nextRoleName);
  const nextRole = await loadRoleByName(nextRoleName);

  const passwordHashOverride = data.password
    ? await hashPassword(data.password)
    : Object.prototype.hasOwnProperty.call(data, "password")
      ? null
      : undefined;

  const semantic = buildSemanticSnapshot({
    currentUser: usuarioActual,
    payload: data,
    roleName: nextRole.nombre,
    passwordHashOverride,
  });

  const incomingFincaIds = normalizeFincaIds(data.finca_ids ?? data.fincas_ids ?? data.fincas);
  const activeAssignments = (usuarioActual.fincaAssignments || [])
    .filter((assignment) => assignment.estado === "ACTIVA")
    .map((assignment) => Number(assignment.finca_id));
  const desiredFincaIds = incomingFincaIds ?? activeAssignments;

  if (semantic.estado === "Activo" && desiredFincaIds.length === 0) {
    throw badRequest("Un usuario activo debe pertenecer al menos a una finca");
  }

  try {
    const updated = await sequelize.transaction(async (transaction) => {
      const usuario = await loadUsuarioById(id, { transaction, lock: true });
      if (!usuario) throw notFound("Usuario no encontrado");

      usuario.cedula = Object.prototype.hasOwnProperty.call(data, "cedula")
        ? normalizeText(data.cedula)
        : usuario.cedula;
      usuario.nombres = Object.prototype.hasOwnProperty.call(data, "nombres")
        ? normalizeText(data.nombres)
        : usuario.nombres;
      usuario.apellidos = Object.prototype.hasOwnProperty.call(data, "apellidos")
        ? normalizeText(data.apellidos)
        : usuario.apellidos;
      usuario.email = semantic.email;
      usuario.telefono = Object.prototype.hasOwnProperty.call(data, "telefono")
        ? normalizeText(data.telefono)
        : usuario.telefono;
      usuario.direccion = Object.prototype.hasOwnProperty.call(data, "direccion")
        ? normalizeText(data.direccion)
        : usuario.direccion;
      usuario.fecha_ingreso = Object.prototype.hasOwnProperty.call(data, "fecha_ingreso")
        ? (data.fecha_ingreso || null)
        : usuario.fecha_ingreso;
      usuario.estado = semantic.estado;
      usuario.tipo = semantic.tipo;
      usuario.password_hash = semantic.passwordHash;
      usuario.role_id = nextRole.id;

      await usuario.save({ transaction });
      if (incomingFincaIds) {
        await syncUsuarioFincas(usuario.id, desiredFincaIds, {
          transaction,
          lock: true,
          currentUser,
        });
      }

      return loadUsuarioById(usuario.id, { transaction });
    });

    return buildUserResponse(updated);
  } catch (error) {
    if (error?.name === "SequelizeUniqueConstraintError") {
      throw conflict("La cédula o el email ya existen en el sistema");
    }
    throw error;
  }
};

exports.desactivarUsuario = async (currentUser, id) => {
  const usuario = await loadUsuarioById(id);
  if (!usuario) throw notFound("Usuario no encontrado");

  ensureTecnicoCanManageTarget(currentUser, usuario.Role?.nombre, "desactivar");
  ensureProtectedUserCanMutate(usuario, { estado: "Inactivo" });

  await sequelize.transaction(async (transaction) => {
    const target = await loadUsuarioById(id, { transaction, lock: true });
    target.estado = "Inactivo";
    await target.save({ transaction });
  });

  return { id: Number(usuario.id), estado: "Inactivo" };
};

exports.obtenerEstadisticas = async () => {
  const registrados = await models.Usuario.count();
  const activos = await models.Usuario.count({ where: { estado: "Activo" } });
  const inactivos = await models.Usuario.count({ where: { estado: ["Inactivo", "Bloqueado"] } });
  return { registrados, activos, inactivos };
};

exports.obtenerPagosUsuario = async (id) => {
  const detalles = await models.NominaDetalle.findAll({
    where: { trabajador_id: id },
    include: [{ model: models.NominaSemana }],
    order: [[{ model: models.NominaSemana }, "fecha_inicio", "DESC"]],
  });

  return detalles.map((detalle) => ({
    id: detalle.id,
    semana_iso: detalle.NominaSemana?.semana_iso,
    fecha_inicio: detalle.NominaSemana?.fecha_inicio,
    fecha_fin: detalle.NominaSemana?.fecha_fin,
    estado_pago: detalle.NominaSemana?.estado,
    monto_total: detalle.monto_total,
    aprobado_at: detalle.NominaSemana?.aprobado_at,
  }));
};

exports.obtenerTareasUsuario = async (id) => {
  const asignaciones = await models.TareaAsignacion.findAll({
    where: { usuario_id: id },
    include: [{ model: models.Tarea, include: [models.TipoActividad, models.Lote] }],
    order: [[{ model: models.Tarea }, "fecha_programada", "DESC"]],
  });

  return asignaciones.map((asignacion) => ({
    id: Number(asignacion.Tarea.id),
    tipo: asignacion.Tarea.TipoActividad?.nombre,
    lote: asignacion.Tarea.Lote?.nombre,
    estado: asignacion.Tarea.estado,
    fecha_programada: asignacion.Tarea.fecha_programada,
  }));
};

exports.obtenerTareasUsuarioPorSemana = async (id) => {
  const asignaciones = await models.TareaAsignacion.findAll({
    where: { usuario_id: id },
    include: [{ model: models.Tarea, include: [models.TipoActividad, models.Lote] }],
    order: [[{ model: models.Tarea }, "fecha_programada", "DESC"]],
  });

  const tareas = asignaciones
    .filter((asignacion) => asignacion.Tarea)
    .map((asignacion) => ({
      id: asignacion.Tarea.id,
      tipo: asignacion.Tarea.TipoActividad?.nombre,
      lote: asignacion.Tarea.Lote?.nombre,
      estado: asignacion.Tarea.estado,
      fecha_programada: asignacion.Tarea.fecha_programada,
      semana_iso: getISOWeek(asignacion.Tarea.fecha_programada),
    }));

  const grouped = {};
  for (const tarea of tareas) {
    if (!grouped[tarea.semana_iso]) grouped[tarea.semana_iso] = [];
    grouped[tarea.semana_iso].push(tarea);
  }

  return Object.keys(grouped)
    .sort((a, b) => (a < b ? 1 : -1))
    .map((iso) => {
      const range = getRangeFromISO(iso);
      return {
        semana_iso: iso,
        fecha_inicio: range.start,
        fecha_fin: range.end,
        items: grouped[iso].sort(
          (left, right) => new Date(right.fecha_programada) - new Date(left.fecha_programada)
        ),
      };
    });
};
