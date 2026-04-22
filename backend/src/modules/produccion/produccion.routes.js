const { Router } = require("express");
const controller = require("./produccion.controller");
const { requireAuth } = require("../../middlewares/auth.middleware");
const { requireRole } = require("../../middlewares/rbac.middleware");
const { rateLimitByUser } = require("../../middlewares/rateLimitByUser.middleware");

const router = Router();

const produccionWriteLimiter = rateLimitByUser({
  windowMs: 60 * 1000,
  max: 25,
  message: { code: "TOO_MANY_REQUESTS", message: "Demasiadas operaciones de produccion. Intenta de nuevo en 1 minuto." },
});

router.get("/stock", requireAuth, requireRole("Propietario", "Tecnico"), controller.obtenerStock);
router.get("/tarea/:tareaId", requireAuth, requireRole("Propietario", "Tecnico"), controller.obtenerPorTarea);

router.post(
  "/reclasificaciones",
  requireAuth,
  produccionWriteLimiter,
  requireRole("Propietario", "Tecnico"),
  controller.reclasificar
);

router.post(
  "/devoluciones/ventas",
  requireAuth,
  produccionWriteLimiter,
  requireRole("Propietario", "Tecnico"),
  controller.registrarDevolucionVenta
);

module.exports = router;
