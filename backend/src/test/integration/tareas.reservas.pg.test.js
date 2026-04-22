const db = require("../../db");
const tareasService = require("../../modules/tareas/tareas.service");

const shouldRun = process.env.RUN_PG_INTEGRATION === "1";
const describePg = shouldRun ? describe : describe.skip;

jest.setTimeout(30000);

async function grantFincaAccess(usuarioId, fincaId) {
  await db.models.UsuarioFinca.findOrCreate({
    where: { usuario_id: usuarioId, finca_id: fincaId },
    defaults: { estado: "ACTIVA" },
  });
}

async function resolveActor() {
  const user = await db.models.Usuario.findOne({
    where: { estado: "Activo" },
    include: [{ model: db.models.Role, where: { nombre: ["Propietario", "Tecnico"] } }],
  });

  if (!user) throw new Error("No existe usuario activo con rol Propietario/Tecnico para integración");
  return {
    sub: user.id,
    role: user.Role.nombre,
  };
}

async function createTaskContext(actor, suffix) {
  const finca = await db.models.Finca.create({
    nombre: `Finca Tareas ${suffix}`,
    hectareas_totales: "4.00",
    ubicacion: "Zona integración",
    estado: "Activo",
  });
  await grantFincaAccess(actor.sub, finca.id);

  const lote = await db.models.Lote.create({
    nombre: `Lote Tareas ${suffix}`,
    finca_id: finca.id,
    superficie_ha: "1.20",
    numero_plantas: 800,
    fecha_siembra: "2025-01-01",
    estado: "Activo",
  });

  const cosecha = await db.models.Cosecha.create({
    finca_id: finca.id,
    nombre: `Cosecha Tareas ${suffix}`,
    numero: Number(String(suffix).slice(-6)),
    codigo: `COSECHA-TAREAS-${suffix}`,
    anio_agricola: "2025-2026",
    fecha_inicio: "2025-01-01",
    estado: "Activa",
  });

  const periodo = await db.models.PeriodoCosecha.create({
    cosecha_id: cosecha.id,
    nombre: "desarrollo",
  });

  const tipoActividad = await db.models.TipoActividad.findOne({ where: { codigo: "nutricion" } });
  if (!tipoActividad) throw new Error("No existe tipoActividad nutricion en seed");

  return { lote, cosecha, periodo, tipoActividad };
}

async function createInventarioItem({ suffix, stockFisico, unidadId }) {
  return db.models.InventarioItem.create({
    nombre: `Item Tarea ${suffix}`,
    categoria: "Insumo",
    unidad_id: unidadId,
    stock_fisico: stockFisico,
    stock_actual: stockFisico,
    stock_reservado: "0.000",
    stock_minimo: "0.000",
    activo: true,
    meta: {},
  });
}

describePg("tareas -> reserva inventario integration", () => {
  let actor;
  let unidadKg;

  beforeAll(async () => {
    await db.sync({ force: true });
    await db.seed();
    actor = await resolveActor();
    unidadKg = await db.models.Unidad.findOne({ where: { codigo: "KG" } });
  });

  afterAll(async () => {
    await db.sequelize.close();
  });

  test("crearTarea intenta reserva EXITOSA cuando hay stock suficiente", async () => {
    const suffix = `${Date.now()}11`;
    const { lote, cosecha, periodo } = await createTaskContext(actor, suffix);
    const item = await createInventarioItem({ suffix, stockFisico: "5.000", unidadId: unidadKg.id });

    const creada = await tareasService.crearTarea(actor, {
      titulo: `Nutrición ${suffix}`,
      fecha_programada: "2026-04-03T08:00:00.000Z",
      lote_id: lote.id,
      cosecha_id: cosecha.id,
      periodo_id: periodo.id,
      tipo_codigo: "nutricion",
      detalle: { metodo_aplicacion: "manual" },
      items: [{ item_id: item.id, cantidad_planificada: 3, unidad_id: unidadKg.id }],
    });

    expect(creada.inventario_reserva?.resultado_global).toBe("EXITOSA");
    expect(creada.inventario_reserva?.detalle?.[0]).toMatchObject({
      cantidad_reservada: "3.000",
      cantidad_faltante: "0.000",
    });

    const reserva = await db.models.ReservaInventario.findOne({ where: { tarea_id: creada.tareaId, item_id: item.id } });
    const estados = await db.models.TareaEstado.findAll({ where: { tarea_id: creada.tareaId }, order: [["id", "ASC"]] });

    expect(reserva).toBeTruthy();
    expect(reserva.estado).toBe("ACTIVA");
    expect(estados.some((row) => String(row.comentario || "").includes("reserva explícita creada correctamente"))).toBe(true);
  });

  test("crearTarea refleja reserva PARCIAL sin romper el flujo", async () => {
    const suffix = `${Date.now()}12`;
    const { lote, cosecha, periodo } = await createTaskContext(actor, suffix);
    const item = await createInventarioItem({ suffix, stockFisico: "4.000", unidadId: unidadKg.id });

    const creada = await tareasService.crearTarea(actor, {
      titulo: `Nutrición ${suffix}`,
      fecha_programada: "2026-04-03T09:00:00.000Z",
      lote_id: lote.id,
      cosecha_id: cosecha.id,
      periodo_id: periodo.id,
      tipo_codigo: "nutricion",
      detalle: { metodo_aplicacion: "manual" },
      items: [{ item_id: item.id, cantidad_planificada: 6, unidad_id: unidadKg.id }],
    });

    expect(creada.inventario_reserva?.resultado_global).toBe("PARCIAL");
    expect(creada.inventario_reserva?.detalle?.[0]).toMatchObject({
      cantidad_reservada: "4.000",
      cantidad_faltante: "2.000",
    });

    const tarea = await db.models.Tarea.findByPk(creada.tareaId);
    const estados = await db.models.TareaEstado.findAll({ where: { tarea_id: creada.tareaId }, order: [["id", "ASC"]] });
    expect(tarea.estado).toBe("Pendiente");
    expect(estados.some((row) => String(row.comentario || "").includes("reserva parcial creada"))).toBe(true);
  });

  test("crearTarea refleja reserva BLOQUEADA cuando no hay stock disponible", async () => {
    const suffix = `${Date.now()}13`;
    const { lote, cosecha, periodo } = await createTaskContext(actor, suffix);
    const item = await createInventarioItem({ suffix, stockFisico: "0.000", unidadId: unidadKg.id });

    const creada = await tareasService.crearTarea(actor, {
      titulo: `Nutrición ${suffix}`,
      fecha_programada: "2026-04-03T10:00:00.000Z",
      lote_id: lote.id,
      cosecha_id: cosecha.id,
      periodo_id: periodo.id,
      tipo_codigo: "nutricion",
      detalle: { metodo_aplicacion: "manual" },
      items: [{ item_id: item.id, cantidad_planificada: 2, unidad_id: unidadKg.id }],
    });

    expect(creada.inventario_reserva?.resultado_global).toBe("BLOQUEADA");
    expect(creada.inventario_reserva?.detalle?.[0]).toMatchObject({
      cantidad_reservada: "0.000",
      cantidad_faltante: "2.000",
    });

    const estados = await db.models.TareaEstado.findAll({ where: { tarea_id: creada.tareaId }, order: [["id", "ASC"]] });
    const reserva = await db.models.ReservaInventario.findOne({ where: { tarea_id: creada.tareaId, item_id: item.id } });
    expect(reserva).toBeNull();
    expect(estados.some((row) => String(row.comentario || "").includes("reserva bloqueada"))).toBe(true);
  });
});
