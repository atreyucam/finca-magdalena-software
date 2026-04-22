const { Router } = require("express");
const controller = require("./tesoreria.controller");
const { requireAuth } = require("../../middlewares/auth.middleware");
const { requireRole } = require("../../middlewares/rbac.middleware");
const { rateLimitByUser } = require("../../middlewares/rateLimitByUser.middleware");

const router = Router();

const tesoreriaWriteLimiter = rateLimitByUser({
  windowMs: 60 * 1000,
  max: 25,
  message: { code: "TOO_MANY_REQUESTS", message: "Demasiadas operaciones de tesoreria. Intenta de nuevo en 1 minuto." },
});

router.get("/cuentas", requireAuth, requireRole("Propietario", "Tecnico"), controller.listarCuentasTesoreria);
router.get("/cuentas/:id", requireAuth, requireRole("Propietario", "Tecnico"), controller.obtenerCuentaTesoreria);
router.post("/cuentas", requireAuth, tesoreriaWriteLimiter, requireRole("Propietario"), controller.crearCuentaTesoreria);

router.get("/movimientos", requireAuth, requireRole("Propietario", "Tecnico"), controller.listarMovimientosTesoreria);

router.get("/cajas/:cuentaId/turno-abierto", requireAuth, requireRole("Propietario", "Tecnico"), controller.obtenerTurnoCajaAbierto);
router.post("/cajas/:cuentaId/aperturas", requireAuth, tesoreriaWriteLimiter, requireRole("Propietario", "Tecnico"), controller.abrirTurnoCaja);
router.post("/cajas/:cuentaId/cierres", requireAuth, tesoreriaWriteLimiter, requireRole("Propietario", "Tecnico"), controller.cerrarTurnoCaja);

router.get("/ventas/:ventaId/cobros", requireAuth, requireRole("Propietario", "Tecnico"), controller.obtenerCobrosVenta);
router.post("/ventas/:ventaId/cobros", requireAuth, tesoreriaWriteLimiter, requireRole("Propietario", "Tecnico"), controller.registrarCobroVenta);

router.get("/compras/:compraId/pagos", requireAuth, requireRole("Propietario", "Tecnico"), controller.obtenerPagosCompra);
router.post("/compras/:compraId/pagos", requireAuth, tesoreriaWriteLimiter, requireRole("Propietario"), controller.registrarPagoCompra);

router.get("/nomina/:nominaDetalleId/pagos", requireAuth, requireRole("Propietario", "Tecnico"), controller.obtenerPagosNomina);
router.post("/nomina/:nominaDetalleId/pagos", requireAuth, tesoreriaWriteLimiter, requireRole("Propietario"), controller.registrarPagoNomina);

router.post("/transferencias", requireAuth, tesoreriaWriteLimiter, requireRole("Propietario"), controller.registrarTransferencia);
router.post("/ajustes", requireAuth, tesoreriaWriteLimiter, requireRole("Propietario"), controller.registrarAjusteTesoreria);

module.exports = router;
