const { models, sequelize } = require("../../db");
const notifs = require("../notificaciones/notificaciones.service");
const {
  assignUsuarioToFinca,
  assertFincaOperable,
  assertFincaScope,
  badRequest,
  listScopedFincaIds,
} = require("./fincaScope.service");

async function emitFincaNotification(title, mensaje, finca, prioridad = "Info") {
  await notifs.crearParaRoles(["Propietario", "Tecnico"], {
    tipo: "General",
    titulo: title,
    mensaje,
    referencia: { finca_id: finca.id },
    prioridad,
  });
}

exports.crearFinca = async (currentUser, data = {}) => {
  if (!data.nombre) throw badRequest("El nombre de la finca es obligatorio");

  const finca = await sequelize.transaction(async (transaction) => {
    const created = await models.Finca.create(data, { transaction });
    await assignUsuarioToFinca(currentUser?.sub ?? currentUser?.id, created.id, { transaction });
    return created;
  });

  await emitFincaNotification(
    "Nueva finca registrada",
    `Se creó "${finca.nombre}".`,
    finca
  );

  return finca;
};

exports.listarFincas = async (currentUser) => {
  const scopedIds = await listScopedFincaIds(currentUser);
  const where = scopedIds.length ? { id: scopedIds } : undefined;

  return models.Finca.findAll({
    where,
    include: [
      {
        model: models.Lote,
        as: "lotes",
        attributes: ["id", "nombre", "superficie_ha", "estado", "numero_plantas"],
      },
    ],
    order: [["nombre", "ASC"]],
  });
};

exports.obtenerFinca = async (currentUser, id) => {
  await assertFincaScope(currentUser, id);
  const finca = await models.Finca.findByPk(id, {
    include: [{ model: models.Lote, as: "lotes" }],
  });
  if (!finca) throw badRequest("Finca no encontrada");
  return finca;
};

exports.editarFinca = async (currentUser, id, data = {}) => {
  await assertFincaScope(currentUser, id);

  const finca = await models.Finca.findByPk(id);
  if (!finca) throw badRequest("Finca no encontrada");

  const fields = ["nombre", "hectareas_totales", "ubicacion", "estado"];
  const antes = {};
  for (const field of fields) antes[field] = finca[field];

  for (const field of fields) {
    if (field in data) finca[field] = data[field];
  }

  await finca.save();

  const cambios = fields.filter((field) => antes[field] !== finca[field]);
  if (cambios.length > 0) {
    const listaCambios = cambios
      .map((field) => {
        const etiqueta = {
          nombre: "Nombre",
          hectareas_totales: "Hectáreas",
          ubicacion: "Ubicación",
          estado: "Estado",
        }[field] || field;

        return `${etiqueta}: "${antes[field] ?? "-"}" → "${finca[field] ?? "-"}"`;
      })
      .join(" | ");

    await emitFincaNotification(
      "Finca actualizada",
      `Se modificó la información de la finca "${finca.nombre}". ${listaCambios}`,
      finca
    );
  }

  return finca.toJSON ? finca.toJSON() : finca;
};

exports.cambiarEstadoFinca = async (currentUser, id, data = {}) => {
  await assertFincaScope(currentUser, id);

  const finca = await models.Finca.findByPk(id);
  if (!finca) throw badRequest("Finca no encontrada");

  const permitido = ["Activo", "Inactivo"];
  const solicitado = data.estado;
  let nuevoEstado = finca.estado;

  if (solicitado) {
    if (!permitido.includes(solicitado)) throw badRequest("estado inválido");
    nuevoEstado = solicitado;
  } else {
    nuevoEstado = finca.estado === "Activo" ? "Inactivo" : "Activo";
  }

  if (nuevoEstado === finca.estado) {
    return finca.toJSON ? finca.toJSON() : finca;
  }

  finca.estado = nuevoEstado;
  await finca.save();

  if (nuevoEstado === "Inactivo") {
    await emitFincaNotification(
      "Finca deshabilitada",
      `La finca "${finca.nombre}" fue marcada como Inactiva.`,
      finca,
      "Alerta"
    );
  } else {
    await emitFincaNotification(
      "Finca habilitada",
      `La finca "${finca.nombre}" fue marcada como Activa.`,
      finca
    );
  }

  return finca.toJSON ? finca.toJSON() : finca;
};

exports.obtenerContexto = async (currentUser, fincaId) => {
  const finca = await assertFincaScope(currentUser, fincaId);
  await assertFincaOperable(finca.id);

  const lotes = await models.Lote.findAll({
    where: {
      finca_id: finca.id,
      estado: "Activo",
    },
    attributes: ["id", "nombre", "superficie_ha", "numero_plantas"],
    order: [["nombre", "ASC"]],
  });

  const cosechaActiva = await models.Cosecha.findOne({
    where: {
      finca_id: finca.id,
      estado: "Activa",
    },
    include: [{ model: models.PeriodoCosecha, attributes: ["id", "nombre"] }],
    attributes: ["id", "nombre", "codigo", "anio_agricola", "fecha_inicio"],
  });

  return {
    finca: {
      id: finca.id,
      nombre: finca.nombre,
      hectareas_totales: finca.hectareas_totales,
      estado: finca.estado,
    },
    lotes,
    cosechaActiva: cosechaActiva || null,
  };
};
