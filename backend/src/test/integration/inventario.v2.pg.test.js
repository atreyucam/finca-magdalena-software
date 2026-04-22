const db = require("../../db");
const inventarioService = require("../../modules/inventario/inventario.service");

const shouldRun = process.env.RUN_PG_INTEGRATION === "1";
const describePg = shouldRun ? describe : describe.skip;

jest.setTimeout(30000);

async function createTaskFixture({ suffix, itemId, unidadId, cantidadPlanificada = "5.000" }) {
  const owner = await db.models.Usuario.findOne({ where: { estado: "Activo" } });
  const tipoActividad = await db.models.TipoActividad.findOne({ where: { codigo: "nutricion" } });
  const numeroCosecha = Number(String(suffix).slice(-6));

  const finca = await db.models.Finca.create({
    nombre: `Finca PG ${suffix}`,
    hectareas_totales: "5.00",
    ubicacion: "Sector prueba",
    estado: "Activo",
  });

  const lote = await db.models.Lote.create({
    nombre: `Lote PG ${suffix}`,
    finca_id: finca.id,
    superficie_ha: "1.25",
    numero_plantas: 1000,
    fecha_siembra: "2025-01-01",
    estado: "Activo",
  });

  const cosecha = await db.models.Cosecha.create({
    finca_id: finca.id,
    nombre: `Cosecha ${suffix}`,
    numero: numeroCosecha,
    codigo: `COSECHA-PG-${suffix}`,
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
    titulo: `Tarea PG ${suffix}`,
    descripcion: "Prueba integración inventario",
    detalles: {},
  });

  const tareaItem = await db.models.TareaItem.create({
    tarea_id: tarea.id,
    item_id: itemId,
    categoria: "Insumo",
    unidad_id: unidadId,
    cantidad_planificada: cantidadPlanificada,
    cantidad_real: "0.000",
    idx: 0,
  });

  return { owner, tarea, tareaItem };
}

describePg("inventario v2 postgres integration", () => {
  let unidadKg;

  beforeAll(async () => {
    await db.sync({ force: true });
    await db.seed();
    unidadKg = await db.models.Unidad.findOne({ where: { codigo: "KG" } });
  });

  afterAll(async () => {
    await db.sequelize.close();
  });

  test("reserva, registra consumo observado y confirma sobre PostgreSQL real", async () => {
    const suffix = `${Date.now()}01`;
    const item = await db.models.InventarioItem.create({
      nombre: `Urea PG ${suffix}`,
      categoria: "Insumo",
      unidad_id: unidadKg.id,
      stock_fisico: "10.000",
      stock_actual: "10.000",
      stock_reservado: "0.000",
      stock_minimo: "1.000",
      activo: true,
      meta: {},
    });
    const fixture = await createTaskFixture({ suffix, itemId: item.id, unidadId: unidadKg.id });

    const reserva = await inventarioService.reservarInventarioParaTarea({
      tarea_id: fixture.tarea.id,
      actor: { id: fixture.owner.id },
      items: [{
        tarea_item_id: fixture.tareaItem.id,
        item_id: item.id,
        cantidad: 5,
        unidad_id: unidadKg.id,
      }],
    });

    expect(reserva.resultado_global).toBe("EXITOSA");
    expect(reserva.detalle[0]).toMatchObject({
      cantidad_reservada: "5.000",
      cantidad_faltante: "0.000",
    });

    const observado = await inventarioService.registrarConsumoObservado({
      tarea_id: fixture.tarea.id,
      tarea_item_id: fixture.tareaItem.id,
      reserva_id: reserva.detalle[0].reserva_id,
      item_id: item.id,
      cantidad_observada: 3,
    });

    expect(observado).toMatchObject({
      cantidad_registrada: "3.000",
      cantidad_confirmada: "0.000",
      stock_fisico: "10.000",
      stock_reservado: "5.000",
    });

    const confirmacion = await inventarioService.confirmarConsumoTarea({
      tarea_id: fixture.tarea.id,
      reserva_id: reserva.detalle[0].reserva_id,
      cantidad_consumida_confirmada: 3,
      actor: { id: fixture.owner.id },
    });

    expect(confirmacion.resultado_global).toBe("CONFIRMADO");
    expect(confirmacion.cantidad_confirmada).toBe("3.000");
    expect(confirmacion.cantidad_liberada).toBe("2.000");

    const itemRefrescado = await db.models.InventarioItem.findByPk(item.id);
    expect(String(itemRefrescado.stock_fisico)).toBe("7.000");
    expect(String(itemRefrescado.stock_actual)).toBe("7.000");
    expect(String(itemRefrescado.stock_reservado)).toBe("0.000");

    const movimiento = await db.models.InventarioMovimiento.findOne({
      where: {
        origen_tipo: "CONSUMO_INVENTARIO",
        origen_id: confirmacion.consumo_id,
      },
    });

    expect(movimiento).toBeTruthy();
    expect(movimiento.tipo_movimiento).toBe("CONSUMO");
    expect(String(movimiento.stock_antes)).toBe("10.000");
    expect(String(movimiento.stock_despues)).toBe("7.000");
  });

  test("cancela reservas activas y libera stock reservado sobre PostgreSQL real", async () => {
    const suffix = `${Date.now()}02`;
    const item = await db.models.InventarioItem.create({
      nombre: `Sulfato PG ${suffix}`,
      categoria: "Insumo",
      unidad_id: unidadKg.id,
      stock_fisico: "8.000",
      stock_actual: "8.000",
      stock_reservado: "0.000",
      stock_minimo: "1.000",
      activo: true,
      meta: {},
    });
    const fixture = await createTaskFixture({ suffix, itemId: item.id, unidadId: unidadKg.id });

    const reserva = await inventarioService.reservarInventarioParaTarea({
      tarea_id: fixture.tarea.id,
      actor: { id: fixture.owner.id },
      items: [{
        tarea_item_id: fixture.tareaItem.id,
        item_id: item.id,
        cantidad: 5,
        unidad_id: unidadKg.id,
      }],
    });

    expect(reserva.resultado_global).toBe("EXITOSA");

    const cancelacion = await inventarioService.cancelarReservasDeTarea({
      tarea_id: fixture.tarea.id,
    });

    expect(cancelacion.reservas_canceladas).toBe(1);
    expect(cancelacion.detalle[0].cantidad_liberada).toBe("5.000");

    const reservaRefrescada = await db.models.ReservaInventario.findByPk(reserva.detalle[0].reserva_id);
    const itemRefrescado = await db.models.InventarioItem.findByPk(item.id);
    expect(reservaRefrescada.estado).toBe("CANCELADA");
    expect(String(reservaRefrescada.cantidad_liberada)).toBe("5.000");
    expect(String(itemRefrescado.stock_reservado)).toBe("0.000");
    expect(String(itemRefrescado.stock_fisico)).toBe("8.000");
  });
});
