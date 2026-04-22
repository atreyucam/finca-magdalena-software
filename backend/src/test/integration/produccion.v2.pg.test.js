const db = require("../../db");
const tareasService = require("../../modules/tareas/tareas.service");
const produccionService = require("../../modules/produccion/produccion.service");

const shouldRun = process.env.RUN_PG_INTEGRATION === "1";
const describePg = shouldRun ? describe : describe.skip;

jest.setTimeout(60000);

async function grantFincaAccess(usuarioId, fincaId) {
  await db.models.UsuarioFinca.findOrCreate({
    where: { usuario_id: usuarioId, finca_id: fincaId },
    defaults: { estado: "ACTIVA" },
  });
}

async function buildActors() {
  const owner = await db.models.Usuario.findOne({
    include: [{ model: db.models.Role, where: { nombre: "Propietario" } }],
    order: [["id", "ASC"]],
  });

  if (!owner) throw new Error("No existe propietario base en seed");

  const trabajadorRole = await db.models.Role.findOne({ where: { nombre: "Trabajador" } });
  if (!trabajadorRole) throw new Error("No existe rol Trabajador en seed");

  const suffix = Date.now();
  const worker = await db.models.Usuario.create({
    cedula: `100${suffix}`,
    nombres: "Trabajador",
    apellidos: `PG ${suffix}`,
    email: `trabajador.${suffix}@pg.test`,
    password_hash: null,
    role_id: trabajadorRole.id,
    estado: "Activo",
    tipo: "Fijo",
    protegido: false,
  });

  return {
    ownerActor: { sub: owner.id, role: owner.Role.nombre },
    workerActor: { sub: worker.id, role: "Trabajador" },
  };
}

async function createHarvestContext(suffix) {
  const finca = await db.models.Finca.create({
    nombre: `Finca Produccion ${suffix}`,
    hectareas_totales: "8.00",
    ubicacion: "Zona PG",
    estado: "Activo",
  });

  const loteA = await db.models.Lote.create({
    nombre: `Lote A ${suffix}`,
    finca_id: finca.id,
    superficie_ha: "2.50",
    numero_plantas: 1200,
    fecha_siembra: "2025-01-15",
    estado: "Activo",
  });

  const loteB = await db.models.Lote.create({
    nombre: `Lote B ${suffix}`,
    finca_id: finca.id,
    superficie_ha: "2.20",
    numero_plantas: 900,
    fecha_siembra: "2025-01-20",
    estado: "Activo",
  });

  const cosecha = await db.models.Cosecha.create({
    finca_id: finca.id,
    nombre: `Cosecha Produccion ${suffix}`,
    numero: Number(String(suffix).slice(-6)),
    codigo: `COSECHA-PROD-${suffix}`,
    anio_agricola: "2026",
    fecha_inicio: "2026-01-01",
    estado: "Activa",
  });

  const periodo = await db.models.PeriodoCosecha.create({
    cosecha_id: cosecha.id,
    nombre: "cosecha",
  });

  return { finca, loteA, loteB, cosecha, periodo };
}

async function executeHarvestFlow({ ownerActor, workerActor, suffix }) {
  const context = await createHarvestContext(suffix);
  await grantFincaAccess(ownerActor.sub, context.finca.id);
  await grantFincaAccess(workerActor.sub, context.finca.id);

  const creada = await tareasService.crearTarea(ownerActor, {
    titulo: `Cosecha ${suffix}`,
    fecha_programada: "2026-04-03T08:00:00.000Z",
    lote_id: context.loteA.id,
    cosecha_id: context.cosecha.id,
    periodo_id: context.periodo.id,
    tipo_codigo: "cosecha",
    detalle: {},
    asignados: [workerActor.sub],
    items: [],
  });

  await tareasService.iniciarTarea(workerActor, creada.tareaId, "Inicio PG", null);
  await tareasService.completarTarea(
    workerActor,
    creada.tareaId,
    {
      comentario: "Cosecha ejecutada",
      detalle: {
        unidad: "gaveta",
        produccion_lotes: [
          {
            lote_id: context.loteA.id,
            clasificacion: { exportacion: 5, nacional: 3, rechazo: 1 },
          },
          {
            lote_id: context.loteB.id,
            clasificacion: { exportacion: 2, nacional: 4, rechazo: 0 },
          },
        ],
      },
    },
    null
  );

  await tareasService.verificarTarea(ownerActor, creada.tareaId, { comentario: "Aprobada PG" }, null);
  return { ...context, tareaId: creada.tareaId };
}

function sumQty(rows, field) {
  return rows.reduce((acc, row) => acc + Number(row[field] || 0), 0);
}

describePg("produccion v2 postgres integration", () => {
  let ownerActor;
  let workerActor;

  beforeAll(async () => {
    await db.sync({ force: true });
    await db.seed();
    ({ ownerActor, workerActor } = await buildActors());
  });

  afterAll(async () => {
    await db.sequelize.close();
  });

  test("tarea verificada de cosecha genera produccion por multiples lotes y clasificaciones", async () => {
    const suffix = `${Date.now()}21`;
    const flow = await executeHarvestFlow({ ownerActor, workerActor, suffix });
    const produccion = await produccionService.listarProduccionPorTarea(flow.tareaId);

    expect(produccion.producciones).toHaveLength(2);
    const porLote = new Map(produccion.producciones.map((row) => [Number(row.lote_id), row]));
    expect(porLote.get(Number(flow.loteA.id)).resumen).toMatchObject({
      exportacion: "5.000",
      nacional: "3.000",
      rechazo: "1.000",
      total: "9.000",
    });
    expect(porLote.get(Number(flow.loteB.id)).resumen).toMatchObject({
      exportacion: "2.000",
      nacional: "4.000",
      rechazo: "0.000",
      total: "6.000",
    });
  });

  test("reclasificacion parcial y total conserva masa y bloquea exceso", async () => {
    const suffix = `${Date.now()}22`;
    const flow = await executeHarvestFlow({ ownerActor, workerActor, suffix });
    const produccion = await produccionService.listarProduccionPorTarea(flow.tareaId);

    const loteA = produccion.producciones.find((row) => Number(row.lote_id) === Number(flow.loteA.id));
    const loteB = produccion.producciones.find((row) => Number(row.lote_id) === Number(flow.loteB.id));
    const detalleExportA = loteA.detalles.find((row) => row.clasificacion === "EXPORTACION");
    const detalleNacionalB = loteB.detalles.find((row) => row.clasificacion === "NACIONAL");

    const parcial = await produccionService.reclasificarProduccion(ownerActor, {
      produccion_detalle_origen_id: detalleExportA.id,
      clasificacion_origen: "EXPORTACION",
      clasificacion_destino: "NACIONAL",
      lote_id: flow.loteA.id,
      cantidad: 2,
    });
    expect(parcial.disponible_origen_restante).toBe("3.000");

    const total = await produccionService.reclasificarProduccion(ownerActor, {
      produccion_detalle_origen_id: detalleNacionalB.id,
      clasificacion_origen: "NACIONAL",
      clasificacion_destino: "RECHAZO",
      lote_id: flow.loteB.id,
      cantidad: 4,
    });
    expect(total.disponible_origen_restante).toBe("0.000");

    await expect(
      produccionService.reclasificarProduccion(ownerActor, {
        produccion_detalle_origen_id: detalleExportA.id,
        clasificacion_origen: "EXPORTACION",
        clasificacion_destino: "RECHAZO",
        lote_id: flow.loteA.id,
        cantidad: 99,
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const stock = await produccionService.obtenerStockProduccion({});
    const rowsActuales = stock.rows.filter((row) =>
      [Number(flow.loteA.id), Number(flow.loteB.id)].includes(Number(row.lote_id))
    );
    expect(sumQty(rowsActuales, "producido_inicial")).toBeCloseTo(15, 3);
    expect(sumQty(rowsActuales, "stock_actual")).toBeCloseTo(15, 3);
  });

  test("schema guards fisicos bloquean cantidades no positivas en detalles y movimientos", async () => {
    const [constraints] = await db.sequelize.query(`
      SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public'
        AND t.relname IN ('produccion_detalles', 'produccion_movimientos')
        AND c.conname IN (
          'produccion_detalles_cantidad_positive_chk',
          'produccion_movimientos_cantidad_positive_chk'
        )
      ORDER BY c.conname
    `);
    expect(constraints.map((row) => row.conname)).toEqual([
      "produccion_detalles_cantidad_positive_chk",
      "produccion_movimientos_cantidad_positive_chk",
    ]);
  });

  test("bloquea reclasificación y generación operativa sobre lote inactivo", async () => {
    const suffix = `${Date.now()}23`;
    const flow = await executeHarvestFlow({ ownerActor, workerActor, suffix });
    const produccion = await produccionService.listarProduccionPorTarea(flow.tareaId);
    const loteA = produccion.producciones.find((row) => Number(row.lote_id) === Number(flow.loteA.id));
    const detalleExportA = loteA.detalles.find((row) => row.clasificacion === "EXPORTACION");

    await db.models.Lote.update({ estado: "Inactivo" }, { where: { id: flow.loteA.id } });

    await expect(
      produccionService.reclasificarProduccion(ownerActor, {
        produccion_detalle_origen_id: detalleExportA.id,
        clasificacion_origen: "EXPORTACION",
        clasificacion_destino: "NACIONAL",
        lote_id: flow.loteA.id,
        cantidad: 1,
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
});
