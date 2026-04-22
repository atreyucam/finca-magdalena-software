jest.mock("../../db", () => ({
  sequelize: {
    transaction: jest.fn(async (fn) => fn({ LOCK: { UPDATE: "UPDATE" } })),
  },
  models: {
    Compra: {
      findOne: jest.fn(),
      create: jest.fn(),
      findByPk: jest.fn(),
      findAndCountAll: jest.fn(),
    },
    CompraDetalle: {
      bulkCreate: jest.fn(),
    },
    Proveedor: {
      findOne: jest.fn(),
    },
    Unidad: {
      findAll: jest.fn(),
    },
    InventarioItem: {
      findAll: jest.fn(),
    },
    InventarioMovimiento: {
      findAll: jest.fn(),
      findOne: jest.fn(),
    },
  },
}));

jest.mock("../../modules/inventario/inventario.service", () => ({
  aplicarIngresoValorizado: jest.fn(),
  revertirIngresoValorizado: jest.fn(),
}));

jest.mock("../../modules/notificaciones/notificaciones.service", () => ({
  crearParaRoles: jest.fn(),
}));

const { sequelize, models } = require("../../db");
const inventarioService = require("../../modules/inventario/inventario.service");
const notificacionesService = require("../../modules/notificaciones/notificaciones.service");
const service = require("../../modules/compras/compras.service");

function buildItem(overrides = {}) {
  return {
    id: 11,
    nombre: "Urea",
    categoria: "Insumo",
    unidad_id: 1,
    activo: true,
    stock_fisico: "10.000",
    stock_actual: "10.000",
    stock_reservado: "0.000",
    costo_promedio: "2.5000",
    Unidad: { id: 1, codigo: "KG", nombre: "Kilogramo" },
    save: jest.fn(async function save() { return this; }),
    ...overrides,
  };
}

function buildCompraDetalleRow(overrides = {}) {
  return {
    id: 501,
    compra_id: 101,
    inventario_item_id: 11,
    cantidad: "10.000",
    costo_unitario: "3.0000",
    subtotal: "30.00",
    ...overrides,
  };
}

function buildLoadedCompra(overrides = {}) {
  return {
    id: 101,
    numero_factura: "FAC-001",
    proveedor_id: 8,
    fecha: "2026-04-05",
    forma_pago: "TRANSFERENCIA",
    subtotal: "42.50",
    total: "42.50",
    saldo_pendiente: "0.00",
    estado: "ACTIVA",
    observaciones: "Compra de prueba",
    cuenta_por_pagar_pendiente: false,
    created_at: "2026-04-05T10:00:00.000Z",
    updated_at: "2026-04-05T10:00:00.000Z",
    proveedor: {
      id: 8,
      nombre: "Proveedor Uno",
      ruc: "1790011223001",
      telefono: null,
      correo: null,
      direccion: null,
      activo: true,
    },
    creador: {
      id: 1,
      nombres: "Alex",
      apellidos: "Camacho",
    },
    anulador: null,
    detalles: [
      {
        ...buildCompraDetalleRow(),
        item: {
          id: 11,
          nombre: "Urea",
          categoria: "Insumo",
          costo_promedio: "2.7500",
          stock_fisico: "20.000",
          stock_reservado: "0.000",
          Unidad: { id: 1, codigo: "KG", nombre: "Kilogramo" },
        },
      },
      {
        id: 502,
        compra_id: 101,
        inventario_item_id: 22,
        cantidad: "5.000",
        costo_unitario: "2.5000",
        subtotal: "12.50",
        item: {
          id: 22,
          nombre: "Machete",
          categoria: "Herramienta",
          costo_promedio: "2.5000",
          stock_fisico: "5.000",
          stock_reservado: "0.000",
          Unidad: { id: 2, codigo: "UND", nombre: "Unidad" },
        },
      },
    ],
    save: jest.fn(async function save() { return this; }),
    ...overrides,
  };
}

describe("compras.service v2", () => {
  let itemInsumo;
  let itemHerramienta;

  beforeEach(() => {
    jest.clearAllMocks();

    itemInsumo = buildItem();
    itemHerramienta = buildItem({
      id: 22,
      nombre: "Machete",
      categoria: "Herramienta",
      unidad_id: 2,
      stock_fisico: "0.000",
      stock_actual: "0.000",
      costo_promedio: "0.0000",
      Unidad: { id: 2, codigo: "UND", nombre: "Unidad" },
    });

    models.Compra.findOne.mockResolvedValue(null);
    models.Proveedor.findOne.mockResolvedValue({ id: 8, activo: true });
    models.Unidad.findAll.mockResolvedValue([
      { id: 1, codigo: "KG", nombre: "Kilogramo" },
      { id: 2, codigo: "UND", nombre: "Unidad" },
    ]);
    models.InventarioItem.findAll.mockResolvedValue([itemInsumo, itemHerramienta]);
    models.Compra.create.mockResolvedValue({ id: 101 });
    models.CompraDetalle.bulkCreate.mockResolvedValue([
      buildCompraDetalleRow(),
      buildCompraDetalleRow({
        id: 502,
        inventario_item_id: 22,
        cantidad: "5.000",
        costo_unitario: "2.5000",
        subtotal: "12.50",
      }),
    ]);
    models.Compra.findByPk.mockResolvedValue(buildLoadedCompra());
    models.Compra.findAndCountAll.mockResolvedValue({
      count: 1,
      rows: [buildLoadedCompra()],
    });
    models.InventarioMovimiento.findAll.mockResolvedValue([]);
    models.InventarioMovimiento.findOne.mockResolvedValue(null);
    inventarioService.aplicarIngresoValorizado.mockImplementation(async ({ item, cantidad, costo_unitario }) => {
      const qty = Number(cantidad);
      const current = Number(item.stock_fisico || 0);
      const average = Number(item.costo_promedio || 0);
      const cost = Number(costo_unitario || 0);
      const nextStock = current + qty;

      item.stock_fisico = nextStock.toFixed(3);
      item.stock_actual = item.stock_fisico;
      item.costo_promedio = nextStock === 0 ? "0.0000" : (((current * average) + (qty * cost)) / nextStock).toFixed(4);
      return {
        stock_fisico: item.stock_fisico,
        stock_actual: item.stock_actual,
        stock_reservado: item.stock_reservado,
        costo_promedio: item.costo_promedio,
      };
    });
    inventarioService.revertirIngresoValorizado.mockImplementation(async ({ item, cantidad, costo_unitario }) => {
      const qty = Number(cantidad);
      const current = Number(item.stock_fisico || 0);
      const average = Number(item.costo_promedio || 0);
      const cost = Number(costo_unitario || 0);
      const nextStock = current - qty;
      const nextValue = (current * average) - (qty * cost);
      if (nextStock < 0 || nextValue < 0) {
        throw Object.assign(new Error("conflict"), { status: 409, code: "CONFLICT" });
      }

      item.stock_fisico = nextStock.toFixed(3);
      item.stock_actual = item.stock_fisico;
      item.costo_promedio = nextStock === 0 ? "0.0000" : (nextValue / nextStock).toFixed(4);
      return {
        stock_fisico: item.stock_fisico,
        stock_actual: item.stock_actual,
        stock_reservado: item.stock_reservado,
        costo_promedio: item.costo_promedio,
      };
    });
    notificacionesService.crearParaRoles.mockResolvedValue([]);
  });

  test("crea compra simple con un producto", async () => {
    models.CompraDetalle.bulkCreate.mockResolvedValue([buildCompraDetalleRow()]);
    models.Compra.findByPk.mockResolvedValue(buildLoadedCompra({ detalles: [buildLoadedCompra().detalles[0]] }));

    const out = await service.crearCompra(
      { sub: 1, role: "Propietario" },
      {
        proveedor_id: 8,
        fecha: "2026-04-05",
        forma_pago: "TRANSFERENCIA",
        detalles: [{ inventario_item_id: 11, cantidad: 10, costo_unitario: 3 }],
      }
    );

    expect(sequelize.transaction).toHaveBeenCalledTimes(1);
    expect(models.Compra.create).toHaveBeenCalledWith(
      expect.objectContaining({
        proveedor_id: 8,
        fecha: "2026-04-05",
        forma_pago: "TRANSFERENCIA",
        total: "30.00",
        subtotal: "30.00",
        estado: "ACTIVA",
      }),
      expect.any(Object)
    );
    expect(out.total).toBe("42.50");
  });

  test("crea compra con multiples productos y recalcula costo promedio", async () => {
    await service.crearCompra(
      { sub: 1, role: "Propietario" },
      {
        proveedor_id: 8,
        fecha: "2026-04-05",
        forma_pago: "EFECTIVO",
        detalles: [
          { inventario_item_id: 11, cantidad: 10, costo_unitario: 3 },
          { inventario_item_id: 22, cantidad: 5, costo_unitario: 2.5 },
        ],
      }
    );

    expect(models.CompraDetalle.bulkCreate).toHaveBeenCalledTimes(1);
    expect(inventarioService.aplicarIngresoValorizado).toHaveBeenCalledTimes(2);
    expect(itemInsumo.costo_promedio).toBe("2.7500");
    expect(itemInsumo.stock_fisico).toBe("20.000");
    expect(itemInsumo.stock_actual).toBe("20.000");
    expect(itemHerramienta.costo_promedio).toBe("2.5000");
  });

  test("rechaza items duplicados dentro de la misma compra", async () => {
    await expect(
      service.crearCompra(
        { sub: 1, role: "Propietario" },
        {
          proveedor_id: 8,
          fecha: "2026-04-05",
          forma_pago: "EFECTIVO",
          detalles: [
            { inventario_item_id: 11, cantidad: 1, costo_unitario: 2 },
            { inventario_item_id: 11, cantidad: 2, costo_unitario: 2.5 },
          ],
        }
      )
    ).rejects.toMatchObject({ status: 400, code: "BAD_REQUEST" });
  });

  test("rechaza compra sin proveedor", async () => {
    await expect(
      service.crearCompra(
        { sub: 1, role: "Propietario" },
        {
          fecha: "2026-04-05",
          forma_pago: "EFECTIVO",
          detalles: [{ inventario_item_id: 11, cantidad: 1, costo_unitario: 2 }],
        }
      )
    ).rejects.toMatchObject({ status: 400, code: "BAD_REQUEST" });
  });

  test("rechaza compra sin forma de pago", async () => {
    await expect(
      service.crearCompra(
        { sub: 1, role: "Propietario" },
        {
          proveedor_id: 8,
          fecha: "2026-04-05",
          detalles: [{ inventario_item_id: 11, cantidad: 1, costo_unitario: 2 }],
        }
      )
    ).rejects.toMatchObject({ status: 400, code: "BAD_REQUEST" });
  });

  test("rechaza compra con detalle vacio", async () => {
    await expect(
      service.crearCompra(
        { sub: 1, role: "Propietario" },
        {
          proveedor_id: 8,
          fecha: "2026-04-05",
          forma_pago: "EFECTIVO",
          detalles: [],
        }
      )
    ).rejects.toMatchObject({ status: 400, code: "BAD_REQUEST" });
  });

  test("rechaza cantidad invalida", async () => {
    await expect(
      service.crearCompra(
        { sub: 1, role: "Propietario" },
        {
          proveedor_id: 8,
          fecha: "2026-04-05",
          forma_pago: "EFECTIVO",
          detalles: [{ inventario_item_id: 11, cantidad: 0, costo_unitario: 2 }],
        }
      )
    ).rejects.toMatchObject({ status: 400, code: "BAD_REQUEST" });
  });

  test("genera movimiento de entrada por linea de compra", async () => {
    await service.crearCompra(
      { sub: 1, role: "Propietario" },
      {
        proveedor_id: 8,
        fecha: "2026-04-05",
        forma_pago: "TRANSFERENCIA",
        detalles: [
          { inventario_item_id: 11, cantidad: 10, costo_unitario: 3 },
          { inventario_item_id: 22, cantidad: 5, costo_unitario: 2.5 },
        ],
      }
    );

    expect(inventarioService.aplicarIngresoValorizado).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        tipo: "ENTRADA_COMPRA",
        referencia: expect.objectContaining({
          referencia_tipo: "COMPRA_DETALLE",
          referencia_id: 501,
        }),
      }),
      expect.any(Object)
    );
  });

  test("compra a credito deja saldo pendiente listo para futura cuenta por pagar", async () => {
    await service.crearCompra(
      { sub: 1, role: "Propietario" },
      {
        proveedor_id: 8,
        fecha: "2026-04-05",
        forma_pago: "CREDITO",
        detalles: [{ inventario_item_id: 11, cantidad: 10, costo_unitario: 3 }],
      }
    );

    expect(models.Compra.create).toHaveBeenCalledWith(
      expect.objectContaining({
        forma_pago: "CREDITO",
        saldo_pendiente: "30.00",
      }),
      expect.any(Object)
    );
  });

  test("obtiene compra por id con trazabilidad de inventario", async () => {
    models.InventarioMovimiento.findAll.mockResolvedValue([
      {
        id: 900,
        tipo_movimiento: "INGRESO",
        tipo: "ENTRADA_COMPRA",
        cantidad: "10.000",
        cantidad_en_base: "10.000",
        stock_antes: "10.000",
        stock_despues: "20.000",
        origen_tipo: "COMPRA_DETALLE",
        origen_id: 501,
        fecha: "2026-04-05T10:00:00.000Z",
        observacion: "Compra 101",
        referencia: { compra_id: 101 },
      },
    ]);

    const out = await service.obtenerCompraPorId(101);

    expect(out.detalles[0].movimientos_inventario[0]).toMatchObject({
      id: 900,
      tipo: "ENTRADA_COMPRA",
      origen_tipo: "COMPRA_DETALLE",
    });
  });

  test("lista compras filtrando por estado y forma de pago", async () => {
    const out = await service.listarCompras({
      estado: "ACTIVA",
      forma_pago: "TRANSFERENCIA",
      fecha: "2026-04-05",
      page: 1,
      pageSize: 10,
    });

    expect(models.Compra.findAndCountAll).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          estado: "ACTIVA",
          forma_pago: "TRANSFERENCIA",
          fecha: "2026-04-05",
        }),
      })
    );
    expect(out.total).toBe(1);
  });

  test("anula compra y genera movimiento inverso", async () => {
    const compraActiva = buildLoadedCompra({
      detalles: [
        {
          ...buildCompraDetalleRow(),
          item: undefined,
        },
      ],
      save: jest.fn(async function save() { return this; }),
    });
    const compraAnulada = buildLoadedCompra({
      estado: "ANULADA",
      saldo_pendiente: "0.00",
      anulada_at: "2026-04-05T11:00:00.000Z",
      motivo_anulacion: "Dato errado",
      anulador: { id: 1, nombres: "Alex", apellidos: "Camacho" },
      detalles: [
        {
          ...buildCompraDetalleRow(),
          item: {
            id: 11,
            nombre: "Urea",
            categoria: "Insumo",
            costo_promedio: "2.5000",
            stock_fisico: "10.000",
            stock_reservado: "0.000",
            Unidad: { id: 1, codigo: "KG", nombre: "Kilogramo" },
          },
        },
      ],
    });

    const itemConCompraAplicada = buildItem({
      stock_fisico: "20.000",
      stock_actual: "20.000",
      costo_promedio: "2.7500",
    });

    models.Compra.findByPk
      .mockResolvedValueOnce(compraActiva)
      .mockResolvedValueOnce(compraActiva)
      .mockResolvedValueOnce(compraAnulada);
    models.InventarioItem.findAll.mockResolvedValue([itemConCompraAplicada]);
    models.InventarioMovimiento.findOne
      .mockResolvedValueOnce({ id: 700, tipo: "ENTRADA_COMPRA" })
      .mockResolvedValueOnce(null);
    models.InventarioMovimiento.findAll.mockResolvedValue([]);

    const out = await service.anularCompra(
      { sub: 1, role: "Propietario" },
      101,
      { motivo: "Dato errado" }
    );

    expect(inventarioService.revertirIngresoValorizado).toHaveBeenCalledWith(
      expect.objectContaining({
        tipo: "AJUSTE_SALIDA",
        referencia: expect.objectContaining({
          referencia_tipo: "COMPRA_ANULACION_DETALLE",
          referencia_id: 501,
        }),
      }),
      expect.any(Object)
    );
    expect(compraActiva.save).toHaveBeenCalledTimes(1);
    expect(out.estado).toBe("ANULADA");
  });

  test("bloquea anulacion si no hay stock disponible suficiente para revertir", async () => {
    const compraActiva = buildLoadedCompra({
      detalles: [{ ...buildCompraDetalleRow(), item: undefined }],
    });
    const itemInsuficiente = buildItem({
      stock_fisico: "2.000",
      stock_actual: "2.000",
      stock_reservado: "1.000",
      costo_promedio: "3.0000",
    });

    models.Compra.findByPk.mockResolvedValue(compraActiva);
    models.InventarioItem.findAll.mockResolvedValue([itemInsuficiente]);
    models.InventarioMovimiento.findOne.mockResolvedValue({ id: 700, tipo: "ENTRADA_COMPRA" });

    await expect(
      service.anularCompra(
        { sub: 1, role: "Propietario" },
        101,
        { motivo: "No aplica" }
      )
    ).rejects.toMatchObject({ status: 409, code: "CONFLICT" });

    expect(inventarioService.revertirIngresoValorizado).not.toHaveBeenCalled();
  });

  test("bloquea anulacion si ya hubo salidas posteriores del item", async () => {
    const compraActiva = buildLoadedCompra({
      detalles: [{ ...buildCompraDetalleRow(), item: undefined }],
    });

    models.Compra.findByPk.mockResolvedValue(compraActiva);
    models.InventarioItem.findAll.mockResolvedValue([itemInsumo]);
    models.InventarioMovimiento.findOne
      .mockResolvedValueOnce({ id: 700, tipo: "ENTRADA_COMPRA" })
      .mockResolvedValueOnce({ id: 701, tipo: "SALIDA" });

    await expect(
      service.anularCompra(
        { sub: 1, role: "Propietario" },
        101
      )
    ).rejects.toMatchObject({ status: 409, code: "CONFLICT" });
  });

  test("no permite anular dos veces", async () => {
    models.Compra.findByPk.mockResolvedValue(buildLoadedCompra({ estado: "ANULADA" }));

    await expect(
      service.anularCompra(
        { sub: 1, role: "Propietario" },
        101
      )
    ).rejects.toMatchObject({ status: 409, code: "CONFLICT" });
  });
});
