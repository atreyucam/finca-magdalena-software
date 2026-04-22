const db = require("../../db");
const comprasService = require("../../modules/compras/compras.service");
const tareasService = require("../../modules/tareas/tareas.service");
const produccionService = require("../../modules/produccion/produccion.service");
const ventasService = require("../../modules/ventas/ventas.service");
const tesoreriaService = require("../../modules/tesoreria/tesoreria.service");

const shouldRun = process.env.RUN_PG_INTEGRATION === "1";
const describePg = shouldRun ? describe : describe.skip;

jest.setTimeout(120000);

async function grantFincaAccess(usuarioId, fincaId) {
  await db.models.UsuarioFinca.findOrCreate({
    where: { usuario_id: usuarioId, finca_id: fincaId },
    defaults: { estado: "ACTIVA" },
  });
}

async function resetAndSeed() {
  await db.sync({ force: true });
  await db.seed();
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
    cedula: `110${suffix}`.slice(0, 10),
    nombres: "Trabajador",
    apellidos: `Tesoreria ${suffix}`,
    email: `tesoreria.worker.${suffix}@pg.test`,
    password_hash: null,
    role_id: trabajadorRole.id,
    estado: "Activo",
    tipo: "Fijo",
    protegido: false,
  });

  return {
    owner,
    worker,
    ownerActor: { sub: owner.id, role: owner.Role.nombre },
    workerActor: { sub: worker.id, role: "Trabajador" },
  };
}

async function createScopedFinca(ownerActor, suffix) {
  const finca = await db.models.Finca.create({
    nombre: `Finca Tesoreria Compra ${suffix}`,
    hectareas_totales: "5.00",
    ubicacion: "Zona PG",
    estado: "Activo",
  });
  await grantFincaAccess(ownerActor.sub, finca.id);
  return finca;
}

async function createProveedor(suffix) {
  const numericSuffix = String(suffix).replace(/\D/g, "").slice(-12);
  return db.models.Proveedor.create({
    nombre: `Proveedor Tesoreria ${suffix}`,
    ruc: numericSuffix.padStart(13, "8"),
    telefono: null,
    correo: null,
    direccion: "Zona Tesoreria",
    activo: true,
  });
}

async function createItem({ suffix, unidadId, nombre, stockFisico = "0.000", costoPromedio = "0.0000" }) {
  return db.models.InventarioItem.create({
    nombre: `${nombre} ${suffix}`,
    categoria: "Insumo",
    unidad_id: unidadId,
    stock_fisico: stockFisico,
    stock_actual: stockFisico,
    stock_reservado: "0.000",
    stock_minimo: "0.000",
    costo_promedio: costoPromedio,
    activo: true,
    meta: {},
  });
}

async function createCuenta({ suffix, tipo, saldoInicial = 0 }) {
  return tesoreriaService.crearCuentaTesoreria({
    nombre: `Cuenta ${tipo} ${suffix}`,
    tipo,
    saldo_inicial: saldoInicial,
    observacion_inicial: `Saldo inicial ${suffix}`,
  });
}

async function createCompraCredito(ownerActor, unidadKg, suffix, totalEsperado = 30) {
  const proveedor = await createProveedor(suffix);
  const item = await createItem({
    suffix,
    unidadId: unidadKg.id,
    nombre: "Compra Credito",
  });
  const finca = await createScopedFinca(ownerActor, suffix);

  const compra = await comprasService.crearCompra(ownerActor, {
    finca_id: finca.id,
    proveedor_id: proveedor.id,
    fecha: "2026-04-05",
    forma_pago: "CREDITO",
    detalles: [{ inventario_item_id: item.id, cantidad: 10, costo_unitario: totalEsperado / 10 }],
  });

  return { compra, proveedor, item, finca };
}

async function createNominaDetalleAprobado(owner, worker, suffix, montoTotal = 90) {
  const nomina = await db.models.NominaSemana.create({
    semana_iso: `TS${String(suffix).replace(/\D/g, "").slice(-8)}`.slice(0, 10),
    fecha_inicio: "2026-03-30",
    fecha_fin: "2026-04-05",
    estado: "APROBADA",
    total_nomina: moneyValue(montoTotal),
    created_by: owner.id,
    approved_by: owner.id,
  });

  const detalle = await db.models.NominaDetalle.create({
    nomina_id: nomina.id,
    trabajador_id: worker.id,
    total_actividades: 5,
    resumen_actividades: {
      fuente: "TEST",
      total_actividades: 5,
      dias_laborados: 5,
      dias_semana: ["Lun", "Mar", "Mie", "Jue", "Vie"],
      actividades: [],
    },
    monto_definido: moneyValue(montoTotal),
    bonificaciones: "0.00",
    descuentos: "0.00",
    motivo_descuento: null,
    total_neto: moneyValue(montoTotal),
    estado: "APROBADO",
  });

  return { nomina, detalle };
}

function moneyValue(value) {
  return Number(value).toFixed(2);
}

async function createHarvestContext(suffix) {
  const finca = await db.models.Finca.create({
    nombre: `Finca Tesoreria ${suffix}`,
    hectareas_totales: "5.00",
    ubicacion: "Zona PG",
    estado: "Activo",
  });

  const lote = await db.models.Lote.create({
    nombre: `Lote Tesoreria ${suffix}`,
    finca_id: finca.id,
    superficie_ha: "1.50",
    numero_plantas: 800,
    fecha_siembra: "2025-01-15",
    estado: "Activo",
  });

  const cosecha = await db.models.Cosecha.create({
    finca_id: finca.id,
    nombre: `Cosecha Tesoreria ${suffix}`,
    numero: Number(String(suffix).replace(/\D/g, "").slice(-6)) || 1,
    codigo: `COSECHA-TS-${suffix}`.slice(0, 40),
    anio_agricola: "2026",
    fecha_inicio: "2026-01-01",
    estado: "Activa",
  });

  const periodo = await db.models.PeriodoCosecha.create({
    cosecha_id: cosecha.id,
    nombre: "cosecha",
  });

  return { finca, lote, cosecha, periodo };
}

async function createCliente(suffix) {
  return db.models.Cliente.create({
    nombre: `Cliente Tesoreria ${suffix}`,
    identificacion: `CLI-TS-${suffix}`,
    activo: true,
  });
}

async function createVentaFacturada(ownerActor, workerActor, suffix, total = 20) {
  const context = await createHarvestContext(suffix);
  await grantFincaAccess(ownerActor.sub, context.finca.id);
  await grantFincaAccess(workerActor.sub, context.finca.id);
  const cliente = await createCliente(suffix);

  const creada = await tareasService.crearTarea(ownerActor, {
    titulo: `Cosecha tesoreria ${suffix}`,
    fecha_programada: "2026-04-03T08:00:00.000Z",
    lote_id: context.lote.id,
    cosecha_id: context.cosecha.id,
    periodo_id: context.periodo.id,
    tipo_codigo: "cosecha",
    detalle: {},
    asignados: [workerActor.sub],
    items: [],
  });

  await tareasService.iniciarTarea(workerActor, creada.tareaId, "Inicio tesoreria", null);
  await tareasService.completarTarea(
    workerActor,
    creada.tareaId,
    {
      comentario: "Cosecha tesoreria",
      detalle: {
        unidad: "gaveta",
        produccion_lotes: [
          {
            lote_id: context.lote.id,
            clasificacion: { exportacion: 5, nacional: 0, rechazo: 0 },
          },
        ],
      },
    },
    null
  );
  await tareasService.verificarTarea(ownerActor, creada.tareaId, { comentario: "Verificada" }, null);

  const produccion = await produccionService.listarProduccionPorTarea(creada.tareaId);
  const detalleExport = produccion.producciones[0].detalles.find((row) => row.clasificacion === "EXPORTACION");

  const borrador = await ventasService.crearVentaBorrador(ownerActor, {
    cliente_id: cliente.id,
    finca_id: context.finca.id,
    tipo: "EXPORTACION",
    observaciones: `Venta ${suffix}`,
  });

  const entregada = await ventasService.registrarEntregaVenta(ownerActor, borrador.id, {
    fecha: "2026-04-04",
    detalles: [{ produccion_detalle_origen_id: detalleExport.id, lote_id: context.lote.id, cantidad_gavetas: 2 }],
  });

  const liquidada = await ventasService.registrarLiquidacionCliente(ownerActor, entregada.id, {
    numero_recibo: `REC-TS-${suffix}`.slice(0, 80),
    fecha: "2026-04-05",
    detalles: [{ clasificacion: "GRANDE", kilos: 10, precio_unitario: total / 10, total }],
  });

  const facturada = await ventasService.registrarFacturaVenta(ownerActor, liquidada.id, {
    forma_pago: "TRANSFERENCIA",
    fecha: "2026-04-06",
    total,
  });

  return facturada;
}

describePg("tesoreria postgres integration", () => {
  let owner;
  let worker;
  let ownerActor;
  let workerActor;
  let unidadKg;

  beforeAll(async () => {
    await resetAndSeed();
    ({ owner, worker, ownerActor, workerActor } = await buildActors());
    unidadKg = await db.models.Unidad.findOne({ where: { codigo: "KG" } });
  });

  afterAll(async () => {
    await db.sequelize.close();
  });

  test("1. crea cuenta CAJA", async () => {
    const cuenta = await createCuenta({ suffix: `${Date.now()}01`, tipo: "CAJA" });
    expect(cuenta.tipo).toBe("CAJA");
    expect(cuenta.saldo_actual).toBe("0.00");
  });

  test("2. crea cuenta BANCO", async () => {
    const cuenta = await createCuenta({ suffix: `${Date.now()}02`, tipo: "BANCO", saldoInicial: 100 });
    expect(cuenta.tipo).toBe("BANCO");
    expect(cuenta.saldo_actual).toBe("100.00");
  });

  test("3-5. abre turno, bloquea segundo turno y cierra con esperado vs real", async () => {
    const suffix = `${Date.now()}03`;
    const caja = await createCuenta({ suffix, tipo: "CAJA", saldoInicial: 50 });

    const abierto = await tesoreriaService.abrirTurnoCaja(ownerActor, caja.id, { saldo_inicial: 50 });
    expect(abierto.estado).toBe("ABIERTO");

    await expect(
      tesoreriaService.abrirTurnoCaja(ownerActor, caja.id, { saldo_inicial: 50 })
    ).rejects.toMatchObject({ code: "CONFLICT" });

    await tesoreriaService.registrarAjusteTesoreria(ownerActor, {
      cuenta_id: caja.id,
      tipo: "INGRESO",
      monto: 25,
      fecha: "2026-04-06",
      observacion: "Ingreso turno",
    });

    const cerrado = await tesoreriaService.cerrarTurnoCaja(ownerActor, caja.id, {
      saldo_final_real: 70,
      observacion_cierre: "Cierre con diferencia",
    });

    expect(cerrado.estado).toBe("CERRADO");
    expect(cerrado.saldo_final_esperado).toBe("75.00");
    expect(cerrado.saldo_final_real).toBe("70.00");
    expect(cerrado.diferencia).toBe("-5.00");
  });

  test("6. registra cobro parcial de venta", async () => {
    const suffix = `${Date.now()}06`;
    const banco = await createCuenta({ suffix, tipo: "BANCO" });
    const venta = await createVentaFacturada(ownerActor, workerActor, suffix, 20);

    expect(venta.fecha_pago).toBeNull();

    const cobro = await tesoreriaService.registrarCobroVenta(ownerActor, venta.id, {
      monto: 5,
      metodo_pago: "TRANSFERENCIA",
      cuenta_id: banco.id,
      fecha: "2026-04-06",
    });

    expect(cobro.venta.total_cobrado).toBe("5.00");
    expect(cobro.venta.saldo_pendiente_cobro).toBe("15.00");
  });

  test("7. registra cobro total de venta", async () => {
    const suffix = `${Date.now()}07`;
    const banco = await createCuenta({ suffix, tipo: "BANCO" });
    const venta = await createVentaFacturada(ownerActor, workerActor, suffix, 20);

    const cobro = await tesoreriaService.registrarCobroVenta(ownerActor, venta.id, {
      monto: 20,
      metodo_pago: "TRANSFERENCIA",
      cuenta_id: banco.id,
      fecha: "2026-04-06",
    });

    expect(cobro.venta.total_cobrado).toBe("20.00");
    expect(cobro.venta.saldo_pendiente_cobro).toBe("0.00");
  });

  test("8. bloquea cobrar mas de lo pendiente", async () => {
    const suffix = `${Date.now()}08`;
    const banco = await createCuenta({ suffix, tipo: "BANCO" });
    const venta = await createVentaFacturada(ownerActor, workerActor, suffix, 20);

    await expect(
      tesoreriaService.registrarCobroVenta(ownerActor, venta.id, {
        monto: 21,
        metodo_pago: "TRANSFERENCIA",
        cuenta_id: banco.id,
        fecha: "2026-04-06",
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  test("9. bloquea metodo incoherente entre cuenta y forma de cobro", async () => {
    const suffix = `${Date.now()}09`;
    const banco = await createCuenta({ suffix, tipo: "BANCO" });
    const caja = await createCuenta({ suffix: `${suffix}b`, tipo: "CAJA" });
    const ventaA = await createVentaFacturada(ownerActor, workerActor, `${suffix}a`, 20);
    const ventaB = await createVentaFacturada(ownerActor, workerActor, `${suffix}b`, 20);

    await expect(
      tesoreriaService.registrarCobroVenta(ownerActor, ventaA.id, {
        monto: 5,
        metodo_pago: "EFECTIVO",
        cuenta_id: banco.id,
        fecha: "2026-04-06",
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await expect(
      tesoreriaService.registrarCobroVenta(ownerActor, ventaB.id, {
        monto: 5,
        metodo_pago: "TRANSFERENCIA",
        cuenta_id: caja.id,
        fecha: "2026-04-06",
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  test("10. registra pago parcial de compra a credito", async () => {
    const suffix = `${Date.now()}10`;
    const banco = await createCuenta({ suffix, tipo: "BANCO", saldoInicial: 100 });
    const { compra } = await createCompraCredito(ownerActor, unidadKg, suffix, 30);

    const pago = await tesoreriaService.registrarPagoCompra(ownerActor, compra.id, {
      monto: 10,
      metodo_pago: "TRANSFERENCIA",
      cuenta_id: banco.id,
      fecha: "2026-04-06",
    });

    expect(pago.compra.saldo_pendiente).toBe("20.00");
    expect(pago.compra.total_pagado).toBe("10.00");
  });

  test("11. registra pago total de compra", async () => {
    const suffix = `${Date.now()}11`;
    const banco = await createCuenta({ suffix, tipo: "BANCO", saldoInicial: 100 });
    const { compra } = await createCompraCredito(ownerActor, unidadKg, suffix, 30);

    const pago = await tesoreriaService.registrarPagoCompra(ownerActor, compra.id, {
      monto: 30,
      metodo_pago: "TRANSFERENCIA",
      cuenta_id: banco.id,
      fecha: "2026-04-06",
    });

    expect(pago.compra.saldo_pendiente).toBe("0.00");
    expect(pago.compra.total_pagado).toBe("30.00");
  });

  test("12. bloquea pagar mas de lo pendiente en compra", async () => {
    const suffix = `${Date.now()}12`;
    const banco = await createCuenta({ suffix, tipo: "BANCO", saldoInicial: 100 });
    const { compra } = await createCompraCredito(ownerActor, unidadKg, suffix, 30);

    await expect(
      tesoreriaService.registrarPagoCompra(ownerActor, compra.id, {
        monto: 31,
        metodo_pago: "TRANSFERENCIA",
        cuenta_id: banco.id,
        fecha: "2026-04-06",
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  test("13. registra pago parcial de nomina", async () => {
    const suffix = `${Date.now()}13`;
    const banco = await createCuenta({ suffix, tipo: "BANCO", saldoInicial: 100 });
    const { detalle } = await createNominaDetalleAprobado(owner, worker, suffix, 90);

    const pago = await tesoreriaService.registrarPagoNomina(ownerActor, detalle.id, {
      monto: 40,
      metodo_pago: "TRANSFERENCIA",
      cuenta_id: banco.id,
      fecha: "2026-04-06",
    });

    expect(pago.nomina.total_pagado).toBe("40.00");
    expect(pago.nomina.saldo_pendiente).toBe("50.00");
  });

  test("14. bloquea exceder pendiente de nomina", async () => {
    const suffix = `${Date.now()}14`;
    const banco = await createCuenta({ suffix, tipo: "BANCO", saldoInicial: 100 });
    const { detalle } = await createNominaDetalleAprobado(owner, worker, suffix, 90);

    await expect(
      tesoreriaService.registrarPagoNomina(ownerActor, detalle.id, {
        monto: 95,
        metodo_pago: "TRANSFERENCIA",
        cuenta_id: banco.id,
        fecha: "2026-04-06",
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  test("15. registra transferencia valida entre cuentas", async () => {
    const suffix = `${Date.now()}15`;
    const banco = await createCuenta({ suffix, tipo: "BANCO", saldoInicial: 100 });
    const caja = await createCuenta({ suffix: `${suffix}c`, tipo: "CAJA", saldoInicial: 20 });
    await tesoreriaService.abrirTurnoCaja(ownerActor, caja.id, { saldo_inicial: 20 });

    const transferencia = await tesoreriaService.registrarTransferencia(ownerActor, {
      cuenta_origen_id: banco.id,
      cuenta_destino_id: caja.id,
      monto: 30,
      fecha: "2026-04-06",
      observacion: "Traslado operativo",
    });

    expect(transferencia.transferencia_id).toBeTruthy();
    expect(transferencia.salida.monto).toBe("30.00");
    expect(transferencia.ingreso.monto).toBe("30.00");
  });

  test("16. bloquea transferencia por saldo insuficiente", async () => {
    const suffix = `${Date.now()}16`;
    const banco = await createCuenta({ suffix, tipo: "BANCO", saldoInicial: 10 });
    const caja = await createCuenta({ suffix: `${suffix}c`, tipo: "CAJA", saldoInicial: 0 });
    await tesoreriaService.abrirTurnoCaja(ownerActor, caja.id, { saldo_inicial: 0 });

    await expect(
      tesoreriaService.registrarTransferencia(ownerActor, {
        cuenta_origen_id: banco.id,
        cuenta_destino_id: caja.id,
        monto: 20,
        fecha: "2026-04-06",
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  test("17. bloquea transferencia con origen igual a destino", async () => {
    const banco = await createCuenta({ suffix: `${Date.now()}17`, tipo: "BANCO", saldoInicial: 10 });
    await expect(
      tesoreriaService.registrarTransferencia(ownerActor, {
        cuenta_origen_id: banco.id,
        cuenta_destino_id: banco.id,
        monto: 5,
        fecha: "2026-04-06",
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  test("18. bloquea movimiento en CAJA sin turno abierto", async () => {
    const caja = await createCuenta({ suffix: `${Date.now()}18`, tipo: "CAJA", saldoInicial: 0 });
    await expect(
      tesoreriaService.registrarAjusteTesoreria(ownerActor, {
        cuenta_id: caja.id,
        tipo: "INGRESO",
        monto: 5,
        fecha: "2026-04-06",
        observacion: "No deberia pasar",
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  test("19. flujo completo compra credito -> pago parcial -> pago total", async () => {
    const suffix = `${Date.now()}19`;
    const banco = await createCuenta({ suffix, tipo: "BANCO", saldoInicial: 100 });
    const { compra } = await createCompraCredito(ownerActor, unidadKg, suffix, 30);

    await tesoreriaService.registrarPagoCompra(ownerActor, compra.id, {
      monto: 12,
      metodo_pago: "TRANSFERENCIA",
      cuenta_id: banco.id,
      fecha: "2026-04-06",
    });
    const final = await tesoreriaService.registrarPagoCompra(ownerActor, compra.id, {
      monto: 18,
      metodo_pago: "TRANSFERENCIA",
      cuenta_id: banco.id,
      fecha: "2026-04-07",
    });

    expect(final.compra.saldo_pendiente).toBe("0.00");
    const pagos = await tesoreriaService.obtenerPagosCompra(compra.id);
    expect(pagos.pagos).toHaveLength(2);
  });

  test("20. flujo completo venta facturada -> cobro parcial -> cobro total", async () => {
    const suffix = `${Date.now()}20`;
    const banco = await createCuenta({ suffix, tipo: "BANCO" });
    const venta = await createVentaFacturada(ownerActor, workerActor, suffix, 20);

    await tesoreriaService.registrarCobroVenta(ownerActor, venta.id, {
      monto: 8,
      metodo_pago: "TRANSFERENCIA",
      cuenta_id: banco.id,
      fecha: "2026-04-06",
    });
    const final = await tesoreriaService.registrarCobroVenta(ownerActor, venta.id, {
      monto: 12,
      metodo_pago: "TRANSFERENCIA",
      cuenta_id: banco.id,
      fecha: "2026-04-07",
    });

    expect(final.venta.saldo_pendiente_cobro).toBe("0.00");
    const cobros = await tesoreriaService.obtenerCobrosVenta(venta.id);
    expect(cobros.cobros).toHaveLength(2);
  });

  test("21. flujo real de transferencia en PostgreSQL", async () => {
    const suffix = `${Date.now()}21`;
    const banco = await createCuenta({ suffix, tipo: "BANCO", saldoInicial: 150 });
    const caja = await createCuenta({ suffix: `${suffix}c`, tipo: "CAJA", saldoInicial: 10 });
    await tesoreriaService.abrirTurnoCaja(ownerActor, caja.id, { saldo_inicial: 10 });

    const transferencia = await tesoreriaService.registrarTransferencia(ownerActor, {
      cuenta_origen_id: banco.id,
      cuenta_destino_id: caja.id,
      monto: 40,
      fecha: "2026-04-06",
      observacion: "Transferencia PG",
    });

    const [cuentaBanco, cuentaCaja] = await Promise.all([
      tesoreriaService.obtenerCuentaTesoreria(banco.id),
      tesoreriaService.obtenerCuentaTesoreria(caja.id),
    ]);

    expect(transferencia.salida.transferencia_id).toBe(transferencia.ingreso.transferencia_id);
    expect(cuentaBanco.saldo_actual).toBe("110.00");
    expect(cuentaCaja.saldo_actual).toBe("50.00");
  });
});
