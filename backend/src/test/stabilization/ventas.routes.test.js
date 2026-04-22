const express = require("express");
const request = require("supertest");

jest.mock("../../middlewares/auth.middleware", () => ({
  requireAuth: (req, _res, next) => {
    req.user = { id: 1, sub: 1, role: "Propietario" };
    next();
  },
}));

jest.mock("../../middlewares/rbac.middleware", () => ({
  requireRole: () => (_req, _res, next) => next(),
}));

jest.mock("../../middlewares/rateLimitByUser.middleware", () => ({
  rateLimitByUser: () => (_req, _res, next) => next(),
}));

jest.mock("../../modules/ventas/ventas.service", () => ({
  crearVentaBorrador: jest.fn(),
  registrarEntregaVenta: jest.fn(),
  registrarLiquidacionCliente: jest.fn(),
  registrarFacturaVenta: jest.fn(),
  registrarDevolucionVenta: jest.fn(),
  cerrarVenta: jest.fn(),
  anularVenta: jest.fn(),
  listarVentas: jest.fn(),
  obtenerVenta: jest.fn(),
  obtenerDisponibilidadLote: jest.fn(),
}));

const ventasService = require("../../modules/ventas/ventas.service");
const ventasRouter = require("../../modules/ventas/ventas.routes");

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/ventas", ventasRouter);
  app.use((err, _req, res, _next) => {
    res.status(err.status || 500).json({
      code: err.code || "INTERNAL_ERROR",
      message: err.message || "Error interno",
    });
  });
  return app;
}

describe("ventas routes v3", () => {
  const app = buildApp();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  test("POST /ventas crea borrador", async () => {
    ventasService.crearVentaBorrador.mockResolvedValue({ id: 101, estado: "BORRADOR" });

    const res = await request(app)
      .post("/ventas")
      .send({
        cliente_id: 10,
        tipo: "EXPORTACION",
        observaciones: "Borrador export",
      });

    expect(res.statusCode).toBe(201);
    expect(ventasService.crearVentaBorrador).toHaveBeenCalledWith(
      expect.objectContaining({ role: "Propietario", sub: 1 }),
      expect.objectContaining({ cliente_id: 10, tipo: "EXPORTACION" })
    );
  });

  test("POST /ventas/:id/entregas propaga detalle trazable", async () => {
    ventasService.registrarEntregaVenta.mockResolvedValue({ id: 55, estado: "ENTREGADA" });

    const res = await request(app)
      .post("/ventas/55/entregas")
      .send({
        fecha: "2026-04-04",
        detalles: [
          {
            produccion_detalle_origen_id: 900,
            lote_id: 5,
            cantidad_gavetas: 4,
          },
        ],
      });

    expect(res.statusCode).toBe(201);
    expect(ventasService.registrarEntregaVenta).toHaveBeenCalledWith(
      expect.objectContaining({ role: "Propietario", sub: 1 }),
      "55",
      expect.objectContaining({
        detalles: [
          expect.objectContaining({
            produccion_detalle_origen_id: 900,
            lote_id: 5,
            cantidad_gavetas: 4,
          }),
        ],
      })
    );
  });

  test("POST /ventas/:id/liquidaciones, facturas, devoluciones, cierre y anulacion usan los servicios correctos", async () => {
    ventasService.registrarLiquidacionCliente.mockResolvedValue({ id: 11, estado: "LIQUIDADA" });
    ventasService.registrarFacturaVenta.mockResolvedValue({ id: 11, estado: "FACTURADA" });
    ventasService.registrarDevolucionVenta.mockResolvedValue({ id: 11, estado: "CON_AJUSTES" });
    ventasService.cerrarVenta.mockResolvedValue({ id: 11, estado: "CERRADA" });
    ventasService.anularVenta.mockResolvedValue({ id: 12, estado: "ANULADA" });

    const liquidacion = await request(app)
      .post("/ventas/11/liquidaciones")
      .send({
        numero_recibo: "REC-11",
        fecha: "2026-04-04",
        detalles: [{ clasificacion: "GRANDE", kilos: 10, precio_unitario: 2, total: 20 }],
      });

    const factura = await request(app)
      .post("/ventas/11/facturas")
      .send({ forma_pago: "TRANSFERENCIA", fecha: "2026-04-05" });

    const devolucion = await request(app)
      .post("/ventas/11/devoluciones")
      .send({
        fecha: "2026-04-06",
        detalles: [
          {
            produccion_detalle_origen_id: 900,
            clasificacion_origen: "EXPORTACION",
            clasificacion_destino: "NACIONAL",
            cantidad_gavetas: 1,
          },
        ],
      });

    const cierre = await request(app).post("/ventas/11/cierre").send({});
    const anulacion = await request(app).post("/ventas/12/anulacion").send({});

    expect(liquidacion.statusCode).toBe(201);
    expect(factura.statusCode).toBe(201);
    expect(devolucion.statusCode).toBe(201);
    expect(cierre.statusCode).toBe(200);
    expect(anulacion.statusCode).toBe(200);
    expect(ventasService.registrarLiquidacionCliente).toHaveBeenCalledWith(
      expect.objectContaining({ role: "Propietario", sub: 1 }),
      "11",
      expect.objectContaining({ numero_recibo: "REC-11" })
    );
    expect(ventasService.registrarFacturaVenta).toHaveBeenCalledWith(
      expect.objectContaining({ role: "Propietario", sub: 1 }),
      "11",
      expect.objectContaining({ forma_pago: "TRANSFERENCIA" })
    );
    expect(ventasService.registrarDevolucionVenta).toHaveBeenCalledWith(
      expect.objectContaining({ role: "Propietario", sub: 1 }),
      "11",
      expect.objectContaining({
        detalles: [expect.objectContaining({ clasificacion_destino: "NACIONAL" })],
      })
    );
    expect(ventasService.cerrarVenta).toHaveBeenCalledWith(
      expect.objectContaining({ role: "Propietario", sub: 1 }),
      "11"
    );
    expect(ventasService.anularVenta).toHaveBeenCalledWith(
      expect.objectContaining({ role: "Propietario", sub: 1 }),
      "12"
    );
  });

  test("GET /ventas, GET /ventas/:id y GET /ventas/disponibilidad/lote/:loteId mantienen contrato HTTP", async () => {
    ventasService.listarVentas.mockResolvedValue({ total: 1, data: [{ id: 1 }] });
    ventasService.obtenerVenta.mockResolvedValue({ id: 90 });
    ventasService.obtenerDisponibilidadLote.mockResolvedValue({ lote: { id: 5 } });

    const listado = await request(app).get("/ventas");
    const detalle = await request(app).get("/ventas/90");
    const disponibilidad = await request(app).get("/ventas/disponibilidad/lote/5");

    expect(listado.statusCode).toBe(200);
    expect(detalle.statusCode).toBe(200);
    expect(disponibilidad.statusCode).toBe(200);
    expect(ventasService.listarVentas).toHaveBeenCalled();
    expect(ventasService.obtenerVenta).toHaveBeenCalledWith("90");
    expect(ventasService.obtenerDisponibilidadLote).toHaveBeenCalledWith("5");
  });
});
