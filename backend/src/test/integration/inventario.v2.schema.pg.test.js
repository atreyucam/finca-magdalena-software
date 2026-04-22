const db = require("../../db");

const shouldRun = process.env.RUN_PG_INTEGRATION === "1";
const describePg = shouldRun ? describe : describe.skip;

jest.setTimeout(30000);

async function createTaskContext(suffix) {
  const owner = await db.models.Usuario.findOne({ where: { estado: "Activo" } });
  const tipoActividad = await db.models.TipoActividad.findOne({ where: { codigo: "nutricion" } });

  const finca = await db.models.Finca.create({
    nombre: `Finca Schema ${suffix}`,
    hectareas_totales: "2.00",
    ubicacion: "Zona schema",
    estado: "Activo",
  });

  const lote = await db.models.Lote.create({
    nombre: `Lote Schema ${suffix}`,
    finca_id: finca.id,
    superficie_ha: "1.00",
    numero_plantas: 500,
    fecha_siembra: "2025-01-01",
    estado: "Activo",
  });

  const cosecha = await db.models.Cosecha.create({
    finca_id: finca.id,
    nombre: `Cosecha Schema ${suffix}`,
    numero: Number(String(suffix).slice(-6)),
    codigo: `COSECHA-SCHEMA-${suffix}`,
    anio_agricola: "2025-2026",
    fecha_inicio: "2025-01-01",
    estado: "Activa",
  });

  const periodo = await db.models.PeriodoCosecha.create({
    cosecha_id: cosecha.id,
    nombre: "desarrollo",
  });

  const tarea = await db.models.Tarea.create({
    tipo_id: tipoActividad.id,
    lote_id: lote.id,
    cosecha_id: cosecha.id,
    periodo_id: periodo.id,
    creador_id: owner.id,
    fecha_programada: new Date("2026-04-03T08:00:00.000Z"),
    titulo: `Tarea Schema ${suffix}`,
    descripcion: "Prueba schema inventario",
    detalles: {},
  });

  return { owner, tarea };
}

describePg("inventario v2 schema guards integration", () => {
  let unidadKg;

  beforeAll(async () => {
    await db.sync({ force: true });
    await db.seed();
    unidadKg = await db.models.Unidad.findOne({ where: { codigo: "KG" } });
  });

  afterAll(async () => {
    await db.sequelize.close();
  });

  test("mantiene un único índice canónico para inventario_items.nombre tras sync repetido", async () => {
    await db.sync();
    await db.sync();

    const [rows] = await db.sequelize.query(`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename = 'inventario_items'
        AND (
          indexname = 'inventario_items_nombre_unique'
          OR indexname LIKE 'inventario_items_nombre_key%'
        )
      ORDER BY indexname
    `);

    expect(rows.map((row) => row.indexname)).toEqual(["inventario_items_nombre_unique"]);
  });

  test("rechaza incoherencias de stock y tipo_movimiento inválido a nivel de BD", async () => {
    const suffix = `${Date.now()}21`;
    const item = await db.models.InventarioItem.create({
      nombre: `Schema Item ${suffix}`,
      categoria: "Insumo",
      unidad_id: unidadKg.id,
      stock_fisico: "5.000",
      stock_actual: "5.000",
      stock_reservado: "0.000",
      stock_minimo: "0.000",
      activo: true,
      meta: {},
    });

    await expect(
      db.sequelize.query(
        'UPDATE inventario_items SET stock_reservado = 6.000 WHERE id = :id',
        { replacements: { id: item.id } }
      )
    ).rejects.toThrow();

    await expect(
      db.sequelize.query(`
        INSERT INTO inventario_movimientos (
          item_id, tipo_movimiento, tipo, cantidad, unidad_id,
          factor_a_unidad_base, cantidad_en_base, stock_antes, stock_despues, stock_resultante
        )
        VALUES (:itemId, 'INVALIDO', 'AJUSTE_ENTRADA', 1.000, :unidadId, 1.00000000, 1.000, 0.000, 1.000, 1.000)
      `, {
        replacements: { itemId: item.id, unidadId: unidadKg.id },
      })
    ).rejects.toThrow();
  });

  test("la unicidad de ReservaInventario sigue aplicando cuando tarea_item_id es NULL", async () => {
    const suffix = `${Date.now()}22`;
    const { tarea } = await createTaskContext(suffix);
    const item = await db.models.InventarioItem.create({
      nombre: `Reserva Null ${suffix}`,
      categoria: "Insumo",
      unidad_id: unidadKg.id,
      stock_fisico: "3.000",
      stock_actual: "3.000",
      stock_reservado: "0.000",
      stock_minimo: "0.000",
      activo: true,
      meta: {},
    });

    await db.models.ReservaInventario.create({
      tarea_id: tarea.id,
      tarea_item_id: null,
      item_id: item.id,
      cantidad_solicitada: "1.000",
      cantidad_reservada: "1.000",
      cantidad_consumida: "0.000",
      cantidad_liberada: "0.000",
      estado: "ACTIVA",
    });

    await expect(
      db.models.ReservaInventario.create({
        tarea_id: tarea.id,
        tarea_item_id: null,
        item_id: item.id,
        cantidad_solicitada: "1.000",
        cantidad_reservada: "1.000",
        cantidad_consumida: "0.000",
        cantidad_liberada: "0.000",
        estado: "ACTIVA",
      })
    ).rejects.toThrow();
  });
});
