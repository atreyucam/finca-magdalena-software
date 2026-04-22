jest.mock("../../db", () => ({
  sequelize: {
    transaction: jest.fn(async (fn) => fn({ LOCK: { UPDATE: "UPDATE" } })),
  },
  models: {
    Cliente: { findOne: jest.fn() },
    Venta: {
      findOne: jest.fn(),
      findByPk: jest.fn(),
      findAndCountAll: jest.fn(),
      create: jest.fn(),
    },
    Lote: { findByPk: jest.fn() },
    Finca: {},
    Usuario: {},
    ProduccionDetalle: { findAll: jest.fn() },
    EntregaVenta: { findOne: jest.fn(), create: jest.fn() },
    EntregaDetalle: { bulkCreate: jest.fn() },
    LiquidacionCliente: { findOne: jest.fn(), create: jest.fn() },
    LiquidacionDetalle: { bulkCreate: jest.fn() },
    FacturaVenta: { findOne: jest.fn(), create: jest.fn() },
    DevolucionVenta: { findAll: jest.fn(), create: jest.fn() },
    DevolucionDetalle: { bulkCreate: jest.fn(), findAll: jest.fn() },
  },
}));

jest.mock("../../modules/notificaciones/notificaciones.service", () => ({
  crearParaRoles: jest.fn(),
}));

jest.mock("../../modules/produccion/produccion.service", () => ({
  obtenerDisponibilidadComercialPorDetalle: jest.fn(),
  obtenerDisponibilidadVentaPorLote: jest.fn(),
  registrarDevolucionDesdeVenta: jest.fn(),
}));

const { sequelize, models } = require("../../db");
const produccionService = require("../../modules/produccion/produccion.service");
const service = require("../../modules/ventas/ventas.service");

function buildVenta(overrides = {}) {
  return {
    id: 10,
    numero_factura: "VTA-000010",
    cliente_id: 50,
    tipo_venta: "EXPORTACION",
    estado: "BORRADOR",
    fecha_entrega: null,
    fecha_liquidacion: null,
    fecha_facturacion: null,
    numero_recibo: null,
    lote_id: null,
    gavetas_entregadas: "0.00",
    gavetas_devueltas: "0.00",
    subtotal: "0.00",
    total: "0.00",
    observacion: null,
    forma_pago: null,
    liquidado_por: null,
    pagado_por: null,
    save: jest.fn(),
    ...overrides,
  };
}

describe("ventas.service v3 unit", () => {
  beforeEach(() => {
    jest.clearAllMocks();

    models.Cliente.findOne.mockResolvedValue({ id: 50, activo: true });
    models.Venta.findOne.mockResolvedValue({ numero_factura: "VTA-000009" });
    models.Venta.create.mockResolvedValue({ id: 10 });
    models.Venta.findByPk.mockResolvedValue(buildVenta());
    models.Venta.findAndCountAll.mockResolvedValue({ count: 0, rows: [] });
    models.ProduccionDetalle.findAll.mockResolvedValue([{ id: 900 }]);
    models.EntregaVenta.findOne.mockResolvedValue(null);
    models.EntregaVenta.create.mockResolvedValue({ id: 100 });
    models.LiquidacionCliente.findOne.mockResolvedValue(null);
    models.LiquidacionCliente.create.mockResolvedValue({ id: 200 });
    models.FacturaVenta.findOne.mockResolvedValue(null);
    models.FacturaVenta.create.mockResolvedValue({ id: 300 });
    models.DevolucionVenta.findAll.mockResolvedValue([]);
    models.DevolucionVenta.create.mockResolvedValue({ id: 400 });
    produccionService.obtenerDisponibilidadComercialPorDetalle.mockResolvedValue({
      produccion_detalle_origen_id: 900,
      lote_id: 5,
      disponible_ventas: 4,
    });
    produccionService.obtenerDisponibilidadVentaPorLote.mockResolvedValue({
      exportacion_disponible: "4.00",
      nacional_disponible: "0.00",
      rechazo_acumulado: "0.00",
    });
    produccionService.registrarDevolucionDesdeVenta.mockResolvedValue({
      movimiento: { id: 1 },
    });
  });

  test("crea borrador con estado BORRADOR", async () => {
    const out = await service.crearVentaBorrador(
      { sub: 7, role: "Tecnico" },
      { cliente_id: 50, tipo: "EXPORTACION", observaciones: "Borrador" }
    );

    expect(sequelize.transaction).toHaveBeenCalledTimes(1);
    expect(models.Venta.create).toHaveBeenCalledWith(
      expect.objectContaining({
        cliente_id: 50,
        tipo_venta: "EXPORTACION",
        estado: "BORRADOR",
        creado_por: 7,
      }),
      expect.any(Object)
    );
    expect(out).toMatchObject({
      id: 10,
      tipo: "EXPORTACION",
      estado: "BORRADOR",
    });
  });

  test("registra entrega y exige disponibilidad por produccion_detalle_origen_id", async () => {
    const ventaLocked = buildVenta({ id: 11, tipo_venta: "EXPORTACION", estado: "BORRADOR" });
    models.Venta.findByPk
      .mockResolvedValueOnce(ventaLocked)
      .mockResolvedValueOnce(
        buildVenta({
          id: 11,
          estado: "ENTREGADA",
          fecha_entrega: "2026-04-04",
          entrega: {
            id: 100,
            fecha: "2026-04-04",
            detalles: [{ id: 1, produccion_detalle_origen_id: 900, lote_id: 5, cantidad_gavetas: "4.00" }],
          },
        })
      );

    const out = await service.registrarEntregaVenta(
      { sub: 1, role: "Propietario" },
      11,
      {
        fecha: "2026-04-04",
        detalles: [{ produccion_detalle_origen_id: 900, lote_id: 5, cantidad_gavetas: 4 }],
      }
    );

    expect(produccionService.obtenerDisponibilidadComercialPorDetalle).toHaveBeenCalledWith(
      expect.objectContaining({ produccion_detalle_origen_id: 900, clasificacion: "EXPORTACION" }),
      expect.any(Object)
    );
    expect(models.ProduccionDetalle.findAll).toHaveBeenCalled();
    expect(models.EntregaDetalle.bulkCreate).toHaveBeenCalledWith(
      [expect.objectContaining({ produccion_detalle_origen_id: 900, lote_id: 5, cantidad_gavetas: "4.00" })],
      expect.any(Object)
    );
    expect(ventaLocked.estado).toBe("ENTREGADA");
    expect(out.estado).toBe("ENTREGADA");
  });

  test("bloquea entrega cuando falta produccion_detalle_origen_id o excede disponibilidad", async () => {
    await expect(
      service.registrarEntregaVenta(
        { sub: 1, role: "Propietario" },
        11,
        {
          fecha: "2026-04-04",
          detalles: [{ lote_id: 5, cantidad_gavetas: 1 }],
        }
      )
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    produccionService.obtenerDisponibilidadComercialPorDetalle.mockResolvedValueOnce({
      produccion_detalle_origen_id: 900,
      lote_id: 5,
      disponible_ventas: 1,
    });
    models.Venta.findByPk.mockResolvedValueOnce(buildVenta({ id: 11, tipo_venta: "EXPORTACION", estado: "BORRADOR" }));

    await expect(
      service.registrarEntregaVenta(
        { sub: 1, role: "Propietario" },
        11,
        {
          fecha: "2026-04-04",
          detalles: [{ produccion_detalle_origen_id: 900, lote_id: 5, cantidad_gavetas: 2 }],
        }
      )
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  test("bloquea liquidacion con clasificacion invalida y factura sin liquidacion", async () => {
    models.Venta.findByPk.mockResolvedValueOnce(buildVenta({ id: 20, tipo_venta: "EXPORTACION", estado: "ENTREGADA" }));
    models.EntregaVenta.findOne.mockResolvedValueOnce({
      id: 100,
      detalles: [{ id: 1, produccion_detalle_origen_id: 900, lote_id: 5, cantidad_gavetas: "4.00" }],
    });

    await expect(
      service.registrarLiquidacionCliente(
        { sub: 1, role: "Propietario" },
        20,
        {
          numero_recibo: "REC-1",
          fecha: "2026-04-04",
          detalles: [{ clasificacion: "PRIMERA", kilos: 10, precio_unitario: 2, total: 20 }],
        }
      )
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    models.Venta.findByPk.mockResolvedValueOnce(buildVenta({ id: 30, estado: "LIQUIDADA" }));
    models.LiquidacionCliente.findOne.mockResolvedValueOnce(null);

    await expect(
      service.registrarFacturaVenta(
        { sub: 1, role: "Propietario" },
        30,
        { forma_pago: "EFECTIVO", fecha: "2026-04-04" }
      )
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  test("anulacion controlada rechaza ventas facturadas o con devoluciones", async () => {
    models.Venta.findByPk.mockResolvedValueOnce(buildVenta({ id: 40, estado: "FACTURADA" }));
    models.FacturaVenta.findOne.mockResolvedValueOnce({ id: 1 });
    models.DevolucionVenta.findAll.mockResolvedValueOnce([]);

    await expect(
      service.anularVenta({ sub: 1, role: "Propietario" }, 40)
    ).rejects.toMatchObject({ code: "CONFLICT" });

    models.Venta.findByPk.mockResolvedValueOnce(buildVenta({ id: 41, estado: "ENTREGADA" }));
    models.FacturaVenta.findOne.mockResolvedValueOnce(null);
    models.DevolucionVenta.findAll.mockResolvedValueOnce([{ id: 1 }]);

    await expect(
      service.anularVenta({ sub: 1, role: "Propietario" }, 41)
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
});
