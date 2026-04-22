const db = require("../../db");
const tareasService = require("../../modules/tareas/tareas.service");
const produccionService = require("../../modules/produccion/produccion.service");
const ventasService = require("../../modules/ventas/ventas.service");

const shouldRun = process.env.RUN_PG_INTEGRATION === "1";
const describePg = shouldRun ? describe : describe.skip;

jest.setTimeout(90000);

let cosechaSequence = 0;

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
    nombre: `Finca Ventas ${suffix}`,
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

  const numeroBase = String(suffix).replace(/\D/g, "").slice(-4) || "1";
  const numero = Number(`${numeroBase}${String((cosechaSequence += 1) % 100).padStart(2, "0")}`);

  const cosecha = await db.models.Cosecha.create({
    finca_id: finca.id,
    nombre: `Cosecha Ventas ${suffix}`,
    numero,
    codigo: `COSECHA-VTA-${suffix}`,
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
  const produccion = await produccionService.listarProduccionPorTarea(creada.tareaId);
  const byLote = new Map(produccion.producciones.map((row) => [Number(row.lote_id), row]));

  return {
    ...context,
    tareaId: creada.tareaId,
    produccion,
    detalleExportA: byLote.get(Number(context.loteA.id)).detalles.find((row) => row.clasificacion === "EXPORTACION"),
    detalleNacionalA: byLote.get(Number(context.loteA.id)).detalles.find((row) => row.clasificacion === "NACIONAL"),
    detalleExportB: byLote.get(Number(context.loteB.id)).detalles.find((row) => row.clasificacion === "EXPORTACION"),
    detalleNacionalB: byLote.get(Number(context.loteB.id)).detalles.find((row) => row.clasificacion === "NACIONAL"),
  };
}

async function createCliente(suffix) {
  return db.models.Cliente.create({
    nombre: `Cliente ${suffix}`,
    identificacion: `CLI-${suffix}`,
    activo: true,
  });
}

async function createDraft(ownerActor, clienteId, tipo, fincaId) {
  return ventasService.crearVentaBorrador(ownerActor, {
    cliente_id: clienteId,
    finca_id: fincaId,
    tipo,
    observaciones: `Borrador ${tipo}`,
  });
}

async function deliverSale(ownerActor, ventaId, detalles) {
  return ventasService.registrarEntregaVenta(ownerActor, ventaId, {
    fecha: "2026-04-04",
    detalles,
  });
}

async function liquidateSale(ownerActor, ventaId, numeroRecibo, detalles) {
  return ventasService.registrarLiquidacionCliente(ownerActor, ventaId, {
    numero_recibo: numeroRecibo,
    fecha: "2026-04-05",
    detalles,
  });
}

describePg("ventas v3 postgres integration", () => {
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

  test("1-4. entrega simple, multi-lote y validaciones de disponibilidad/origen", async () => {
    const suffix = `${Date.now()}01`;
    const flow = await executeHarvestFlow({ ownerActor, workerActor, suffix });
    const cliente = await createCliente(suffix);

    const simpleDraft = await createDraft(ownerActor, cliente.id, "EXPORTACION", flow.finca.id);
    const simple = await deliverSale(ownerActor, simpleDraft.id, [
      { produccion_detalle_origen_id: flow.detalleExportA.id, lote_id: flow.loteA.id, cantidad_gavetas: 2 },
    ]);
    expect(simple.estado).toBe("ENTREGADA");
    expect(simple.resumen).toMatchObject({ es_multi_lote: false, cantidad_gavetas_entregadas: 2 });

    const multiDraft = await createDraft(ownerActor, cliente.id, "EXPORTACION", flow.finca.id);
    const multi = await deliverSale(ownerActor, multiDraft.id, [
      { produccion_detalle_origen_id: flow.detalleExportA.id, lote_id: flow.loteA.id, cantidad_gavetas: 1 },
      { produccion_detalle_origen_id: flow.detalleExportB.id, lote_id: flow.loteB.id, cantidad_gavetas: 2 },
    ]);
    expect(multi.estado).toBe("ENTREGADA");
    expect(multi.resumen).toMatchObject({ es_multi_lote: true, lotes_count: 2 });

    const exceedDraft = await createDraft(ownerActor, cliente.id, "EXPORTACION", flow.finca.id);
    await expect(
      deliverSale(ownerActor, exceedDraft.id, [
        { produccion_detalle_origen_id: flow.detalleExportA.id, lote_id: flow.loteA.id, cantidad_gavetas: 99 },
      ])
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const missingRootDraft = await createDraft(ownerActor, cliente.id, "EXPORTACION", flow.finca.id);
    await expect(
      ventasService.registrarEntregaVenta(ownerActor, missingRootDraft.id, {
        fecha: "2026-04-04",
        detalles: [{ lote_id: flow.loteA.id, cantidad_gavetas: 1 }],
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  test("4.1 bloquea venta multi-lote con mezcla de fincas", async () => {
    const suffixA = `${Date.now()}01A`;
    const suffixB = `${Date.now()}01B`;
    const flowA = await executeHarvestFlow({ ownerActor, workerActor, suffix: suffixA });
    const flowB = await executeHarvestFlow({ ownerActor, workerActor, suffix: suffixB });
    const cliente = await createCliente(`${Date.now()}-mix`);

    const draft = await createDraft(ownerActor, cliente.id, "EXPORTACION", flowA.finca.id);
    await expect(
      deliverSale(ownerActor, draft.id, [
        { produccion_detalle_origen_id: flowA.detalleExportA.id, lote_id: flowA.loteA.id, cantidad_gavetas: 1 },
        { produccion_detalle_origen_id: flowB.detalleExportA.id, lote_id: flowB.loteA.id, cantidad_gavetas: 1 },
      ])
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  test("5-8. liquidacion exportacion/nacional y bloqueos por clasificacion o secuencia", async () => {
    const suffix = `${Date.now()}02`;
    const flow = await executeHarvestFlow({ ownerActor, workerActor, suffix });
    const cliente = await createCliente(suffix);

    const exportDraft = await createDraft(ownerActor, cliente.id, "EXPORTACION", flow.finca.id);
    const exportSale = await deliverSale(ownerActor, exportDraft.id, [
      { produccion_detalle_origen_id: flow.detalleExportA.id, lote_id: flow.loteA.id, cantidad_gavetas: 2 },
    ]);
    const exportLiquidated = await liquidateSale(ownerActor, exportSale.id, `REC-${suffix}-EXP`, [
      { clasificacion: "GRANDE", kilos: 10, precio_unitario: 2, total: 20 },
      { clasificacion: "PEQUENA", kilos: 4, precio_unitario: 1.5, total: 6 },
    ]);
    expect(exportLiquidated.estado).toBe("LIQUIDADA");
    expect(exportLiquidated.liquidacion.detalles.map((row) => row.clasificacion)).toEqual(["GRANDE", "PEQUENA"]);
    expect(exportLiquidated.liquidacion.consistencia_entrega_liquidacion).toMatchObject({
      alerta: false,
    });

    const nationalDraft = await createDraft(ownerActor, cliente.id, "NACIONAL", flow.finca.id);
    const nationalSale = await deliverSale(ownerActor, nationalDraft.id, [
      { produccion_detalle_origen_id: flow.detalleNacionalA.id, lote_id: flow.loteA.id, cantidad_gavetas: 1 },
      { produccion_detalle_origen_id: flow.detalleNacionalB.id, lote_id: flow.loteB.id, cantidad_gavetas: 4 },
    ]);
    const nationalLiquidated = await liquidateSale(ownerActor, nationalSale.id, `REC-${suffix}-NAC`, [
      { clasificacion: "PRIMERA", kilos: 5, precio_unitario: 2, total: 10 },
      { clasificacion: "SEGUNDA", kilos: 4, precio_unitario: 1.8, total: 7.2 },
      { clasificacion: "TERCERA", kilos: 3, precio_unitario: 1.5, total: 4.5 },
      { clasificacion: "CUARTA", kilos: 2, precio_unitario: 1.2, total: 2.4 },
      { clasificacion: "QUINTA", kilos: 1, precio_unitario: 1, total: 1 },
    ]);
    expect(nationalLiquidated.estado).toBe("LIQUIDADA");
    expect(nationalLiquidated.liquidacion.detalles).toHaveLength(5);

    const invalidClassDraft = await createDraft(ownerActor, cliente.id, "EXPORTACION", flow.finca.id);
    const invalidClassSale = await deliverSale(ownerActor, invalidClassDraft.id, [
      { produccion_detalle_origen_id: flow.detalleExportA.id, lote_id: flow.loteA.id, cantidad_gavetas: 1 },
    ]);
    await expect(
      liquidateSale(ownerActor, invalidClassSale.id, `REC-${suffix}-INVALID`, [
        { clasificacion: "PRIMERA", kilos: 2, precio_unitario: 2, total: 4 },
      ])
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const noDeliveryDraft = await createDraft(ownerActor, cliente.id, "EXPORTACION", flow.finca.id);
    await expect(
      liquidateSale(ownerActor, noDeliveryDraft.id, `REC-${suffix}-NO-DELIVERY`, [
        { clasificacion: "GRANDE", kilos: 1, precio_unitario: 1, total: 1 },
      ])
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const warningDraft = await createDraft(ownerActor, cliente.id, "EXPORTACION", flow.finca.id);
    const warningSale = await deliverSale(ownerActor, warningDraft.id, [
      { produccion_detalle_origen_id: flow.detalleExportB.id, lote_id: flow.loteB.id, cantidad_gavetas: 1 },
    ]);
    const warningLiquidated = await liquidateSale(ownerActor, warningSale.id, `REC-${suffix}-WARN`, [
      { clasificacion: "GRANDE", kilos: 100, precio_unitario: 2, total: 200 },
    ]);
    expect(warningLiquidated.liquidacion.consistencia_entrega_liquidacion).toMatchObject({
      alerta: true,
    });
    expect(warningLiquidated.alertas[0]).toMatchObject({
      codigo: "ENTREGA_LIQUIDACION_FUERA_DE_RANGO",
      nivel: "WARNING",
    });
  });

  test("9-11. facturacion posterior a liquidacion y bloqueo sin liquidacion", async () => {
    const suffix = `${Date.now()}03`;
    const flow = await executeHarvestFlow({ ownerActor, workerActor, suffix });
    const cliente = await createCliente(suffix);

    const draft = await createDraft(ownerActor, cliente.id, "EXPORTACION", flow.finca.id);
    const delivered = await deliverSale(ownerActor, draft.id, [
      { produccion_detalle_origen_id: flow.detalleExportA.id, lote_id: flow.loteA.id, cantidad_gavetas: 2 },
    ]);
    const liquidated = await liquidateSale(ownerActor, delivered.id, `REC-${suffix}`, [
      { clasificacion: "GRANDE", kilos: 10, precio_unitario: 2, total: 20 },
    ]);

    const factura = await ventasService.registrarFacturaVenta(ownerActor, liquidated.id, {
      forma_pago: "TRANSFERENCIA",
      fecha: "2026-04-06",
    });
    expect(factura.estado).toBe("FACTURADA");
    expect(factura.factura).toMatchObject({
      forma_pago: "TRANSFERENCIA",
      total: 20,
      total_snapshot: 20,
    });
    expect(factura.factura.detalle_snapshot).toMatchObject({
      numero_recibo: `REC-${suffix}`,
      detalles: [expect.objectContaining({ clasificacion: "GRANDE", kilos: 10, total: 20 })],
    });

    await db.models.LiquidacionDetalle.update(
      { kilos: "99.000", precio_unitario: "2.0000", total: "198.00" },
      { where: { liquidacion_id: factura.liquidacion.id } }
    );
    const facturaReloaded = await ventasService.obtenerVenta(factura.id);
    expect(facturaReloaded.factura).toMatchObject({
      total_snapshot: 20,
    });
    expect(facturaReloaded.factura.detalle_snapshot.detalles[0]).toMatchObject({
      kilos: 10,
      total: 20,
    });

    const facturaCredito = await ventasService.registrarFacturaVenta(
      ownerActor,
      (
        await liquidateSale(
          ownerActor,
          (
            await deliverSale(ownerActor, (await createDraft(ownerActor, cliente.id, "NACIONAL", flow.finca.id)).id, [
              { produccion_detalle_origen_id: flow.detalleNacionalB.id, lote_id: flow.loteB.id, cantidad_gavetas: 1 },
            ])
          ).id,
          `REC-${suffix}-2`,
          [{ clasificacion: "PRIMERA", kilos: 2, precio_unitario: 3, total: 6 }]
        )
      ).id,
      { forma_pago: "CREDITO", fecha: "2026-04-06" }
    );
    expect(facturaCredito.factura.forma_pago).toBe("CREDITO");

    const noLiquidation = await createDraft(ownerActor, cliente.id, "EXPORTACION", flow.finca.id);
    await expect(
      ventasService.registrarFacturaVenta(ownerActor, noLiquidation.id, {
        forma_pago: "EFECTIVO",
        fecha: "2026-04-06",
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  test("12-16. devoluciones validas, bloqueo de destino/cantidad y trazabilidad por origen", async () => {
    const suffix = `${Date.now()}04`;
    const flow = await executeHarvestFlow({ ownerActor, workerActor, suffix });
    const cliente = await createCliente(suffix);

    const exportSale = await liquidateSale(
      ownerActor,
      (
        await deliverSale(ownerActor, (await createDraft(ownerActor, cliente.id, "EXPORTACION", flow.finca.id)).id, [
          { produccion_detalle_origen_id: flow.detalleExportA.id, lote_id: flow.loteA.id, cantidad_gavetas: 2 },
        ])
      ).id,
      `REC-${suffix}-EXP`,
      [{ clasificacion: "GRANDE", kilos: 10, precio_unitario: 2, total: 20 }]
    );
    const exportEntregaDetalle = exportSale.entrega.detalles[0];
    const devolucionExp = await ventasService.registrarDevolucionVenta(ownerActor, exportSale.id, {
      fecha: "2026-04-06",
      detalles: [
        {
          entrega_detalle_id: exportEntregaDetalle.id,
          produccion_detalle_origen_id: flow.detalleExportA.id,
          clasificacion_origen: "EXPORTACION",
          clasificacion_destino: "NACIONAL",
          cantidad_gavetas: 1,
        },
      ],
    });
    expect(devolucionExp.estado).toBe("CON_AJUSTES");
    expect(devolucionExp.devoluciones[0].detalles[0]).toMatchObject({
      entrega_detalle_id: exportEntregaDetalle.id,
      produccion_detalle_origen_id: flow.detalleExportA.id,
      clasificacion_destino: "NACIONAL",
      cantidad_gavetas: 1,
    });
    expect(devolucionExp.devoluciones[0].detalles[0].trazabilidad_origen).toMatchObject({
      entrega_id: exportSale.entrega.id,
      entrega_detalle_id: exportEntregaDetalle.id,
      lote_id: Number(flow.loteA.id),
      produccion_detalle_origen_id: flow.detalleExportA.id,
    });

    const nationalSale = await liquidateSale(
      ownerActor,
      (
        await deliverSale(ownerActor, (await createDraft(ownerActor, cliente.id, "NACIONAL", flow.finca.id)).id, [
          { produccion_detalle_origen_id: flow.detalleNacionalB.id, lote_id: flow.loteB.id, cantidad_gavetas: 1 },
        ])
      ).id,
      `REC-${suffix}-NAC`,
      [{ clasificacion: "PRIMERA", kilos: 2, precio_unitario: 3, total: 6 }]
    );
    const nationalEntregaDetalle = nationalSale.entrega.detalles[0];
    const devolucionNac = await ventasService.registrarDevolucionVenta(ownerActor, nationalSale.id, {
      fecha: "2026-04-06",
      detalles: [
        {
          entrega_detalle_id: nationalEntregaDetalle.id,
          produccion_detalle_origen_id: flow.detalleNacionalB.id,
          clasificacion_origen: "NACIONAL",
          clasificacion_destino: "RECHAZO",
          cantidad_gavetas: 1,
        },
      ],
    });
    expect(devolucionNac.devoluciones[0].detalles[0].clasificacion_destino).toBe("RECHAZO");

    await expect(
      ventasService.registrarDevolucionVenta(ownerActor, exportSale.id, {
        fecha: "2026-04-06",
        detalles: [
          {
            entrega_detalle_id: exportEntregaDetalle.id,
            produccion_detalle_origen_id: flow.detalleExportA.id,
            clasificacion_origen: "EXPORTACION",
            clasificacion_destino: "RECHAZO",
            cantidad_gavetas: 1,
          },
        ],
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await expect(
      ventasService.registrarDevolucionVenta(ownerActor, exportSale.id, {
        fecha: "2026-04-06",
        detalles: [
          {
            entrega_detalle_id: exportEntregaDetalle.id,
            produccion_detalle_origen_id: flow.detalleExportA.id,
            clasificacion_origen: "EXPORTACION",
            clasificacion_destino: "NACIONAL",
            cantidad_gavetas: 5,
          },
        ],
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const devolucionDetalle = await db.models.DevolucionDetalle.findOne({
      where: { produccion_detalle_origen_id: flow.detalleExportA.id },
      order: [["id", "DESC"]],
    });
    const movimiento = await db.models.ProduccionMovimiento.findOne({
      where: { referencia_tipo: "VENTA", referencia_id: exportSale.id },
      order: [["id", "DESC"]],
    });
    expect(Number(devolucionDetalle.produccion_detalle_origen_id)).toBe(Number(flow.detalleExportA.id));
    expect(Number(devolucionDetalle.entrega_detalle_id)).toBe(Number(exportEntregaDetalle.id));
    expect(Number(movimiento.produccion_detalle_origen_id)).toBe(Number(flow.detalleExportA.id));
  });

  test("17-19. flujo completo, estado CON_AJUSTES y compatibilidad con Produccion V2 en PostgreSQL real", async () => {
    const suffix = `${Date.now()}05`;
    const flow = await executeHarvestFlow({ ownerActor, workerActor, suffix });
    const cliente = await createCliente(suffix);

    const draft = await createDraft(ownerActor, cliente.id, "EXPORTACION", flow.finca.id);
    expect(draft.estado).toBe("BORRADOR");

    const delivered = await deliverSale(ownerActor, draft.id, [
      { produccion_detalle_origen_id: flow.detalleExportA.id, lote_id: flow.loteA.id, cantidad_gavetas: 2 },
    ]);
    const liquidated = await liquidateSale(ownerActor, delivered.id, `REC-${suffix}-FULL`, [
      { clasificacion: "GRANDE", kilos: 10, precio_unitario: 2, total: 20 },
    ]);
    const invoiced = await ventasService.registrarFacturaVenta(ownerActor, liquidated.id, {
      forma_pago: "EFECTIVO",
      fecha: "2026-04-06",
    });
    expect(invoiced.estado).toBe("FACTURADA");

    const entregaDetalle = invoiced.entrega.detalles[0];
    const adjusted = await ventasService.registrarDevolucionVenta(ownerActor, invoiced.id, {
      fecha: "2026-04-07",
      detalles: [
        {
          entrega_detalle_id: entregaDetalle.id,
          produccion_detalle_origen_id: flow.detalleExportA.id,
          clasificacion_origen: "EXPORTACION",
          clasificacion_destino: "NACIONAL",
          cantidad_gavetas: 1,
        },
      ],
    });
    expect(adjusted.estado).toBe("CON_AJUSTES");

    const closed = await ventasService.cerrarVenta(ownerActor, adjusted.id);
    expect(closed.estado).toBe("CERRADA");

    const disponibilidad = await produccionService.obtenerDisponibilidadVentaPorLote(flow.loteA.id);
    expect(disponibilidad.exportacion_disponible).toBe("3.00");
    expect(disponibilidad.nacional_disponible).toBe("4.00");
    expect(disponibilidad.rechazo_acumulado).toBe("1.00");

    const stock = await produccionService.obtenerStockProduccion({ lote_id: flow.loteA.id });
    const exportacion = stock.rows.find((row) => row.clasificacion === "EXPORTACION");
    const nacional = stock.rows.find((row) => row.clasificacion === "NACIONAL");
    expect(exportacion.comprometido_ventas).toBe("1.000");
    expect(nacional.stock_actual).toBe("4.000");
  });

  test("20. concurrencia real en entrega evita sobreventa del mismo origen", async () => {
    const suffix = `${Date.now()}06`;
    const flow = await executeHarvestFlow({ ownerActor, workerActor, suffix });
    const cliente = await createCliente(suffix);

    const draftA = await createDraft(ownerActor, cliente.id, "EXPORTACION", flow.finca.id);
    const draftB = await createDraft(ownerActor, cliente.id, "EXPORTACION", flow.finca.id);

    const [first, second] = await Promise.allSettled([
      deliverSale(ownerActor, draftA.id, [
        { produccion_detalle_origen_id: flow.detalleExportA.id, lote_id: flow.loteA.id, cantidad_gavetas: 4 },
      ]),
      deliverSale(ownerActor, draftB.id, [
        { produccion_detalle_origen_id: flow.detalleExportA.id, lote_id: flow.loteA.id, cantidad_gavetas: 4 },
      ]),
    ]);

    const fulfilled = [first, second].filter((row) => row.status === "fulfilled");
    const rejected = [first, second].filter((row) => row.status === "rejected");

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({ code: "BAD_REQUEST" });

    const disponibilidad = await produccionService.obtenerDisponibilidadVentaPorLote(flow.loteA.id);
    expect(disponibilidad.exportacion_disponible).toBe("1.00");
  });

  test("21. anular venta solo permite BORRADOR o ENTREGADA y libera compromiso comercial", async () => {
    const suffix = `${Date.now()}07`;
    const flow = await executeHarvestFlow({ ownerActor, workerActor, suffix });
    const cliente = await createCliente(suffix);

    const draft = await createDraft(ownerActor, cliente.id, "EXPORTACION", flow.finca.id);
    const anuladaBorrador = await ventasService.anularVenta(ownerActor, draft.id);
    expect(anuladaBorrador.estado).toBe("ANULADA");

    const entregada = await deliverSale(ownerActor, (await createDraft(ownerActor, cliente.id, "EXPORTACION", flow.finca.id)).id, [
      { produccion_detalle_origen_id: flow.detalleExportA.id, lote_id: flow.loteA.id, cantidad_gavetas: 2 },
    ]);
    const disponibilidadAntes = await produccionService.obtenerDisponibilidadVentaPorLote(flow.loteA.id);
    expect(disponibilidadAntes.exportacion_disponible).toBe("3.00");

    const anuladaEntregada = await ventasService.anularVenta(ownerActor, entregada.id);
    expect(anuladaEntregada.estado).toBe("ANULADA");

    const disponibilidadDespues = await produccionService.obtenerDisponibilidadVentaPorLote(flow.loteA.id);
    expect(disponibilidadDespues.exportacion_disponible).toBe("5.00");

    const liquidada = await liquidateSale(
      ownerActor,
      (
        await deliverSale(ownerActor, (await createDraft(ownerActor, cliente.id, "EXPORTACION", flow.finca.id)).id, [
          { produccion_detalle_origen_id: flow.detalleExportB.id, lote_id: flow.loteB.id, cantidad_gavetas: 1 },
        ])
      ).id,
      `REC-${suffix}-ANULAR`,
      [{ clasificacion: "GRANDE", kilos: 5, precio_unitario: 2, total: 10 }]
    );

    await expect(ventasService.anularVenta(ownerActor, liquidada.id)).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });
});
