const db = require("../../db");
const comprasService = require("../../modules/compras/compras.service");
const inventarioService = require("../../modules/inventario/inventario.service");
const tesoreriaService = require("../../modules/tesoreria/tesoreria.service");

const shouldRun = process.env.RUN_PG_INTEGRATION === "1";
const describePg = shouldRun ? describe : describe.skip;

jest.setTimeout(30000);

async function createFincaConAcceso(usuarioId, suffix) {
  const finca = await db.models.Finca.create({
    nombre: `Finca Compras ${suffix}`,
    hectareas_totales: "12.00",
    ubicacion: "Zona PG Compras",
    estado: "Activo",
  });
  await db.models.UsuarioFinca.create({
    usuario_id: usuarioId,
    finca_id: finca.id,
    estado: "ACTIVA",
  });
  return finca;
}

async function createProveedor(suffix) {
  const numericSuffix = String(suffix).replace(/\D/g, "").slice(-12);
  return db.models.Proveedor.create({
    nombre: `Proveedor PG ${suffix}`,
    ruc: numericSuffix.padStart(13, "1"),
    telefono: null,
    correo: null,
    direccion: "Zona de pruebas",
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

async function resetAndSeed() {
  await db.sync({ force: true });
  await db.seed();
}

async function createCuentaTesoreriaPago(ownerActor, { suffix, formaPago, saldoInicial = 500 }) {
  const tipo = formaPago === "EFECTIVO" ? "CAJA" : "BANCO";
  const cuenta = await tesoreriaService.crearCuentaTesoreria({
    nombre: `Cuenta compra ${formaPago} ${suffix}`,
    tipo,
    saldo_inicial: saldoInicial,
    observacion_inicial: `Fondeo compras ${suffix}`,
  });

  if (tipo === "CAJA") {
    await tesoreriaService.abrirTurnoCaja(ownerActor, cuenta.id, { saldo_inicial: saldoInicial });
  }

  return cuenta;
}

describePg("compras v2 postgres integration", () => {
  let unidadKg;
  let ownerActor;
  let fincaBase;

  beforeAll(async () => {
    await resetAndSeed();

    unidadKg = await db.models.Unidad.findOne({ where: { codigo: "KG" } });
    const owner = await db.models.Usuario.findOne({ where: { estado: "Activo" } });
    ownerActor = { sub: owner.id, role: "Propietario" };
    fincaBase = await createFincaConAcceso(owner.id, "base");
  });

  afterAll(async () => {
    await db.sequelize.close();
  });

  test("crea compra simple sobre PostgreSQL real, mueve stock y recalcula costo promedio", async () => {
    const suffix = `${Date.now()}01`;
    const proveedor = await createProveedor(suffix);
    const banco = await createCuentaTesoreriaPago(ownerActor, {
      suffix,
      formaPago: "TRANSFERENCIA",
      saldoInicial: 200,
    });
    const item = await createItem({
      suffix,
      unidadId: unidadKg.id,
      nombre: "Urea PG",
      stockFisico: "10.000",
      costoPromedio: "2.5000",
    });

    const compra = await comprasService.crearCompra(ownerActor, {
      finca_id: fincaBase.id,
      proveedor_id: proveedor.id,
      fecha: "2026-04-05",
      forma_pago: "TRANSFERENCIA",
      cuenta_id: banco.id,
      detalles: [{ inventario_item_id: item.id, cantidad: 10, costo_unitario: 3 }],
    });

    expect(compra.estado).toBe("ACTIVA");
    expect(compra.total).toBe("30.00");
    expect(compra.detalles).toHaveLength(1);

    const itemRefrescado = await db.models.InventarioItem.findByPk(item.id);
    expect(String(itemRefrescado.stock_fisico)).toBe("20.000");
    expect(String(itemRefrescado.stock_actual)).toBe("20.000");
    expect(String(itemRefrescado.costo_promedio)).toBe("2.7500");

    const movimiento = await db.models.InventarioMovimiento.findOne({
      where: {
        origen_tipo: "COMPRA_DETALLE",
        origen_id: compra.detalles[0].id,
      },
    });
    expect(movimiento).toBeTruthy();
    expect(movimiento.tipo).toBe("ENTRADA_COMPRA");
    expect(movimiento.tipo_movimiento).toBe("INGRESO");
    expect(movimiento.referencia.valorizacion.costo_promedio_despues).toBe("2.7500");
  });

  test("crea compra multi-producto a credito sobre PostgreSQL real", async () => {
    const suffix = `${Date.now()}02`;
    const proveedor = await createProveedor(suffix);
    const itemA = await createItem({
      suffix,
      unidadId: unidadKg.id,
      nombre: "Sulfato PG",
    });
    const itemB = await createItem({
      suffix: `${suffix}b`,
      unidadId: unidadKg.id,
      nombre: "Calcio PG",
    });

    const compra = await comprasService.crearCompra(ownerActor, {
      finca_id: fincaBase.id,
      proveedor_id: proveedor.id,
      fecha: "2026-04-05",
      forma_pago: "CREDITO",
      detalles: [
        { inventario_item_id: itemA.id, cantidad: 4, costo_unitario: 2.5 },
        { inventario_item_id: itemB.id, cantidad: 6, costo_unitario: 1.75 },
      ],
    });

    expect(compra.total).toBe("20.50");
    expect(compra.saldo_pendiente).toBe("20.50");
    expect(compra.cuenta_por_pagar_pendiente).toBe(true);
    expect(compra.detalles).toHaveLength(2);

    const [itemARefrescado, itemBRefrescado] = await Promise.all([
      db.models.InventarioItem.findByPk(itemA.id),
      db.models.InventarioItem.findByPk(itemB.id),
    ]);
    expect(String(itemARefrescado.stock_fisico)).toBe("4.000");
    expect(String(itemBRefrescado.stock_fisico)).toBe("6.000");
    expect(String(itemARefrescado.costo_promedio)).toBe("2.5000");
    expect(String(itemBRefrescado.costo_promedio)).toBe("1.7500");
  });

  test("calcula costo promedio exacto con decimales finos sin redondeo prematuro", async () => {
    const suffix = `${Date.now()}03`;
    const proveedor = await createProveedor(suffix);
    const caja = await createCuentaTesoreriaPago(ownerActor, {
      suffix,
      formaPago: "EFECTIVO",
      saldoInicial: 50,
    });
    const item = await createItem({
      suffix,
      unidadId: unidadKg.id,
      nombre: "Decimal PG",
      stockFisico: "1.000",
      costoPromedio: "0.1111",
    });

    await comprasService.crearCompra(ownerActor, {
      finca_id: fincaBase.id,
      proveedor_id: proveedor.id,
      fecha: "2026-04-05",
      forma_pago: "EFECTIVO",
      cuenta_id: caja.id,
      detalles: [{ inventario_item_id: item.id, cantidad: 1, costo_unitario: 0.4428 }],
    });

    const itemRefrescado = await db.models.InventarioItem.findByPk(item.id);
    expect(String(itemRefrescado.stock_fisico)).toBe("2.000");
    expect(String(itemRefrescado.costo_promedio)).toBe("0.2770");
  });

  test("restaura exactamente stock y costo promedio al anular de inmediato", async () => {
    const suffix = `${Date.now()}04`;
    const proveedor = await createProveedor(suffix);
    const item = await createItem({
      suffix,
      unidadId: unidadKg.id,
      nombre: "Reversion Exacta PG",
      stockFisico: "1.000",
      costoPromedio: "0.1111",
    });

    const compra = await comprasService.crearCompra(ownerActor, {
      finca_id: fincaBase.id,
      proveedor_id: proveedor.id,
      fecha: "2026-04-05",
      forma_pago: "CREDITO",
      detalles: [{ inventario_item_id: item.id, cantidad: 1, costo_unitario: 0.4428 }],
    });

    const anulada = await comprasService.anularCompra(ownerActor, compra.id, {
      motivo: "Reversion exacta",
    });

    expect(anulada.estado).toBe("ANULADA");

    const itemRefrescado = await db.models.InventarioItem.findByPk(item.id);
    expect(String(itemRefrescado.stock_fisico)).toBe("1.000");
    expect(String(itemRefrescado.stock_actual)).toBe("1.000");
    expect(String(itemRefrescado.costo_promedio)).toBe("0.1111");
  });

  test("mantiene promedio ponderado correcto en compras sucesivas del mismo item", async () => {
    const suffix = `${Date.now()}05`;
    const proveedor = await createProveedor(suffix);
    const banco = await createCuentaTesoreriaPago(ownerActor, {
      suffix,
      formaPago: "TRANSFERENCIA",
      saldoInicial: 100,
    });
    const item = await createItem({
      suffix,
      unidadId: unidadKg.id,
      nombre: "Promedio Secuencial PG",
      stockFisico: "10.000",
      costoPromedio: "2.5000",
    });

    await comprasService.crearCompra(ownerActor, {
      finca_id: fincaBase.id,
      proveedor_id: proveedor.id,
      fecha: "2026-04-05",
      forma_pago: "TRANSFERENCIA",
      cuenta_id: banco.id,
      detalles: [{ inventario_item_id: item.id, cantidad: 10, costo_unitario: 3 }],
    });
    await comprasService.crearCompra(ownerActor, {
      finca_id: fincaBase.id,
      proveedor_id: proveedor.id,
      fecha: "2026-04-05",
      forma_pago: "TRANSFERENCIA",
      cuenta_id: banco.id,
      detalles: [{ inventario_item_id: item.id, cantidad: 5, costo_unitario: 2.2 }],
    });

    const itemRefrescado = await db.models.InventarioItem.findByPk(item.id);
    expect(String(itemRefrescado.stock_fisico)).toBe("25.000");
    expect(String(itemRefrescado.costo_promedio)).toBe("2.6400");
  });

  test("anula compra intermedia si solo hubo ingresos posteriores y el inventario sigue consistente", async () => {
    const suffix = `${Date.now()}06`;
    const proveedor = await createProveedor(suffix);
    const item = await createItem({
      suffix,
      unidadId: unidadKg.id,
      nombre: "Anulacion Intermedia PG",
    });

    const compraA = await comprasService.crearCompra(ownerActor, {
      finca_id: fincaBase.id,
      proveedor_id: proveedor.id,
      fecha: "2026-04-05",
      forma_pago: "CREDITO",
      detalles: [{ inventario_item_id: item.id, cantidad: 10, costo_unitario: 2 }],
    });
    await comprasService.crearCompra(ownerActor, {
      finca_id: fincaBase.id,
      proveedor_id: proveedor.id,
      fecha: "2026-04-05",
      forma_pago: "CREDITO",
      detalles: [{ inventario_item_id: item.id, cantidad: 10, costo_unitario: 4 }],
    });

    const anulada = await comprasService.anularCompra(ownerActor, compraA.id, {
      motivo: "Eliminar ingreso inicial",
    });

    expect(anulada.estado).toBe("ANULADA");

    const itemRefrescado = await db.models.InventarioItem.findByPk(item.id);
    expect(String(itemRefrescado.stock_fisico)).toBe("10.000");
    expect(String(itemRefrescado.costo_promedio)).toBe("4.0000");
  });

  test("bloquea anulacion si no hay stock disponible suficiente para revertir", async () => {
    const suffix = `${Date.now()}07`;
    const proveedor = await createProveedor(suffix);
    const item = await createItem({
      suffix,
      unidadId: unidadKg.id,
      nombre: "Stock Insuficiente PG",
    });

    const compra = await comprasService.crearCompra(ownerActor, {
      finca_id: fincaBase.id,
      proveedor_id: proveedor.id,
      fecha: "2026-04-05",
      forma_pago: "CREDITO",
      detalles: [{ inventario_item_id: item.id, cantidad: 5, costo_unitario: 3 }],
    });

    const itemReservable = await db.models.InventarioItem.findByPk(item.id);
    await itemReservable.update({ stock_reservado: "4.000" });

    await expect(
      comprasService.anularCompra(ownerActor, compra.id, { motivo: "Debe bloquearse por disponible" })
    ).rejects.toMatchObject({ status: 409, code: "CONFLICT" });
  });

  test("bloquea anulacion con salidas posteriores aunque el stock actual alcance, explicando la limitacion economica", async () => {
    const suffix = `${Date.now()}08`;
    const proveedor = await createProveedor(suffix);
    const item = await createItem({
      suffix,
      unidadId: unidadKg.id,
      nombre: "Salida Posterior PG",
      stockFisico: "10.000",
      costoPromedio: "1.0000",
    });

    const compraA = await comprasService.crearCompra(ownerActor, {
      finca_id: fincaBase.id,
      proveedor_id: proveedor.id,
      fecha: "2026-04-05",
      forma_pago: "CREDITO",
      detalles: [{ inventario_item_id: item.id, cantidad: 5, costo_unitario: 3 }],
    });

    await comprasService.crearCompra(ownerActor, {
      finca_id: fincaBase.id,
      proveedor_id: proveedor.id,
      fecha: "2026-04-05",
      forma_pago: "CREDITO",
      detalles: [{ inventario_item_id: item.id, cantidad: 10, costo_unitario: 4 }],
    });

    const itemParaSalida = await db.models.InventarioItem.findByPk(item.id);
    await inventarioService._moverStock({
      item: itemParaSalida,
      tipo: "AJUSTE_SALIDA",
      cantidad: 1,
      unidad_id: itemParaSalida.unidad_id,
      motivo: "Salida posterior de prueba",
      referencia: {
        referencia_tipo: "TEST_AJUSTE",
        referencia_id: compraA.id,
        usuario_id: ownerActor.sub,
      },
    });

    await expect(
      comprasService.anularCompra(ownerActor, compraA.id, { motivo: "Debe bloquearse por valorizacion" })
    ).rejects.toMatchObject({
      status: 409,
      code: "CONFLICT",
      message: expect.stringContaining("restaurar exactamente el estado economico"),
    });
  });

  test("rechaza items duplicados dentro de una misma compra en PostgreSQL real", async () => {
    const suffix = `${Date.now()}09`;
    const proveedor = await createProveedor(suffix);
    const caja = await createCuentaTesoreriaPago(ownerActor, {
      suffix,
      formaPago: "EFECTIVO",
      saldoInicial: 50,
    });
    const item = await createItem({
      suffix,
      unidadId: unidadKg.id,
      nombre: "Duplicado PG",
    });

    await expect(
      comprasService.crearCompra(ownerActor, {
        finca_id: fincaBase.id,
        proveedor_id: proveedor.id,
        fecha: "2026-04-05",
        forma_pago: "EFECTIVO",
        cuenta_id: caja.id,
        detalles: [
          { inventario_item_id: item.id, cantidad: 1, costo_unitario: 2 },
          { inventario_item_id: item.id, cantidad: 2, costo_unitario: 2.5 },
        ],
      })
    ).rejects.toMatchObject({ status: 400, code: "BAD_REQUEST" });
  });

  test("mantiene consistencia en dos compras simultaneas del mismo item", async () => {
    const suffix = `${Date.now()}10`;
    const proveedor = await createProveedor(suffix);
    const banco = await createCuentaTesoreriaPago(ownerActor, {
      suffix,
      formaPago: "TRANSFERENCIA",
      saldoInicial: 200,
    });
    const item = await createItem({
      suffix,
      unidadId: unidadKg.id,
      nombre: "Concurrencia PG",
    });

    await Promise.all([
      comprasService.crearCompra(ownerActor, {
        finca_id: fincaBase.id,
        proveedor_id: proveedor.id,
        fecha: "2026-04-05",
        forma_pago: "TRANSFERENCIA",
        cuenta_id: banco.id,
        detalles: [{ inventario_item_id: item.id, cantidad: 10, costo_unitario: 2 }],
      }),
      comprasService.crearCompra(ownerActor, {
        finca_id: fincaBase.id,
        proveedor_id: proveedor.id,
        fecha: "2026-04-05",
        forma_pago: "TRANSFERENCIA",
        cuenta_id: banco.id,
        detalles: [{ inventario_item_id: item.id, cantidad: 10, costo_unitario: 4 }],
      }),
    ]);

    const itemRefrescado = await db.models.InventarioItem.findByPk(item.id);
    expect(String(itemRefrescado.stock_fisico)).toBe("20.000");
    expect(String(itemRefrescado.costo_promedio)).toBe("3.0000");
  });

  test("no permite anular compra con pagos registrados en Tesoreria", async () => {
    const suffix = `${Date.now()}11`;
    const proveedor = await createProveedor(suffix);
    const banco = await createCuentaTesoreriaPago(ownerActor, {
      suffix,
      formaPago: "TRANSFERENCIA",
      saldoInicial: 100,
    });
    const item = await createItem({
      suffix,
      unidadId: unidadKg.id,
      nombre: "Compra Pagada PG",
    });

    const compra = await comprasService.crearCompra(ownerActor, {
      finca_id: fincaBase.id,
      proveedor_id: proveedor.id,
      fecha: "2026-04-05",
      forma_pago: "TRANSFERENCIA",
      cuenta_id: banco.id,
      detalles: [{ inventario_item_id: item.id, cantidad: 5, costo_unitario: 4 }],
    });

    await expect(
      comprasService.anularCompra(ownerActor, compra.id, { motivo: "No deberia anularse" })
    ).rejects.toMatchObject({
      status: 409,
      code: "CONFLICT",
      message: "No se puede anular la compra porque tiene pagos registrados en Tesorería",
    });
  });

  test("compra contado genera pago y movimiento de tesoreria", async () => {
    const suffix = `${Date.now()}12`;
    const proveedor = await createProveedor(suffix);
    const caja = await createCuentaTesoreriaPago(ownerActor, {
      suffix,
      formaPago: "EFECTIVO",
      saldoInicial: 100,
    });
    const item = await createItem({
      suffix,
      unidadId: unidadKg.id,
      nombre: "Pago Caja PG",
    });

    const compra = await comprasService.crearCompra(ownerActor, {
      finca_id: fincaBase.id,
      proveedor_id: proveedor.id,
      fecha: "2026-04-05",
      forma_pago: "EFECTIVO",
      cuenta_id: caja.id,
      detalles: [{ inventario_item_id: item.id, cantidad: 4, costo_unitario: 5 }],
    });

    expect(compra.saldo_pendiente).toBe("0.00");
    expect(compra.pagos).toHaveLength(1);
    expect(compra.pagos[0].cuenta_id).toBe(caja.id);

    const movimiento = await db.models.MovimientoTesoreria.findOne({
      where: {
        origen_tipo: "COMPRA",
        origen_id: compra.id,
        cuenta_id: caja.id,
      },
    });
    expect(movimiento).toBeTruthy();
    expect(String(movimiento.tipo)).toBe("SALIDA");
    expect(String(movimiento.monto)).toBe("20.00");
  });

  test("compra transferencia genera pago y movimiento de tesoreria", async () => {
    const suffix = `${Date.now()}13`;
    const proveedor = await createProveedor(suffix);
    const banco = await createCuentaTesoreriaPago(ownerActor, {
      suffix,
      formaPago: "TRANSFERENCIA",
      saldoInicial: 100,
    });
    const item = await createItem({
      suffix,
      unidadId: unidadKg.id,
      nombre: "Pago Banco PG",
    });

    const compra = await comprasService.crearCompra(ownerActor, {
      finca_id: fincaBase.id,
      proveedor_id: proveedor.id,
      fecha: "2026-04-05",
      forma_pago: "TRANSFERENCIA",
      cuenta_id: banco.id,
      detalles: [{ inventario_item_id: item.id, cantidad: 3, costo_unitario: 7 }],
    });

    expect(compra.saldo_pendiente).toBe("0.00");
    expect(compra.pagos).toHaveLength(1);
    expect(compra.pagos[0].cuenta_id).toBe(banco.id);

    const movimiento = await db.models.MovimientoTesoreria.findOne({
      where: {
        origen_tipo: "COMPRA",
        origen_id: compra.id,
        cuenta_id: banco.id,
      },
    });
    expect(movimiento).toBeTruthy();
    expect(String(movimiento.tipo)).toBe("SALIDA");
    expect(String(movimiento.monto)).toBe("21.00");
  });

  test("crea los constraints de compras en PostgreSQL y bloquea datos invalidos", async () => {
    const expectedConstraints = [
      "compras_totales_non_negative_chk",
      "compras_subtotal_matches_total_chk",
      "compras_credito_consistency_chk",
      "compra_detalles_non_negative_chk",
      "compra_detalles_subtotal_matches_chk",
    ];
    const [constraints] = await db.sequelize.query(`
      SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public'
        AND c.conname IN (${expectedConstraints.map((name) => `'${name}'`).join(", ")})
    `);

    const constraintNames = new Set(constraints.map((row) => row.conname));
    for (const constraintName of expectedConstraints) {
      expect(constraintNames.has(constraintName)).toBe(true);
    }

    const [indexes] = await db.sequelize.query(`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename = 'compras'
        AND indexname = 'compras_numero_factura_unique_not_null'
    `);
    expect(indexes).toHaveLength(1);

    const suffix = `${Date.now()}11`;
    const proveedor = await createProveedor(suffix);
    const item = await createItem({
      suffix,
      unidadId: unidadKg.id,
      nombre: "Constraint PG",
    });

    await expect(
      db.models.Compra.create({
        numero_factura: `INV-${suffix}`,
        finca_id: fincaBase.id,
        proveedor_id: proveedor.id,
        fecha: "2026-04-05",
        forma_pago: "EFECTIVO",
        subtotal: "10.00",
        total: "10.00",
        saldo_pendiente: "1.00",
        estado: "ACTIVA",
        creado_por: ownerActor.sub,
      })
    ).rejects.toThrow();

    const compraValida = await db.models.Compra.create({
      numero_factura: `OK-${suffix}`,
      finca_id: fincaBase.id,
      proveedor_id: proveedor.id,
      fecha: "2026-04-05",
      forma_pago: "EFECTIVO",
      subtotal: "10.00",
      total: "10.00",
      saldo_pendiente: "0.00",
      estado: "ACTIVA",
      creado_por: ownerActor.sub,
    });

    await expect(
      db.models.CompraDetalle.create({
        compra_id: compraValida.id,
        inventario_item_id: item.id,
        cantidad: "0.000",
        costo_unitario: "1.0000",
        subtotal: "0.00",
      })
    ).rejects.toThrow();
  });
});
