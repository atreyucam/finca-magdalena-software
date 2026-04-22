const { Router } = require("express");
const controller = require("./nomina.controller");
const { requireAuth } = require("../../middlewares/auth.middleware");
const { requireRole } = require("../../middlewares/rbac.middleware");
const { rateLimitByUser } = require("../../middlewares/rateLimitByUser.middleware");
const { getRangeFromISO } = require("../../utils/week");

const router = Router();

const nominaWriteLimiter = rateLimitByUser({
  windowMs: 60 * 1000,
  max: 15,
  message: { code: "TOO_MANY_REQUESTS", message: "Demasiadas operaciones de nomina. Intenta de nuevo en 1 minuto." },
});

router.get("/", requireAuth, requireRole("Propietario", "Tecnico"), controller.listarNominas);
router.post("/", requireAuth, nominaWriteLimiter, requireRole("Propietario", "Tecnico"), controller.generarNominaSemanal);
router.get("/borradores", requireAuth, requireRole("Propietario", "Tecnico"), controller.listarNominasBorrador);
router.get("/mios", requireAuth, requireRole("Propietario", "Tecnico", "Trabajador"), controller.misRecibos);

// Alias legacy para el frontend actual montado sobre /pagos.
router.post("/semana", requireAuth, nominaWriteLimiter, requireRole("Propietario", "Tecnico"), (req, _res, next) => {
  try {
    if (req.body?.semana_iso && (!req.body?.fecha_inicio || !req.body?.fecha_fin)) {
      const range = getRangeFromISO(req.body.semana_iso);
      req.body = {
        ...req.body,
        fecha_inicio: range.start,
        fecha_fin: range.end,
      };
    }
    next();
  } catch (error) {
    next(error);
  }
}, controller.generarNominaSemanal);

router.get("/semana", requireAuth, requireRole("Propietario", "Tecnico"), async (req, res, next) => {
  try {
    if (req.query?.nomina_id) {
      req.params.id = req.query.nomina_id;
      return controller.obtenerNominaPorId(req, res, next);
    }

    if (req.query?.semana_iso) {
      const range = getRangeFromISO(req.query.semana_iso);
      const rows = await require("./nomina.service").listarNominas({
        fecha_inicio: range.start,
        fecha_fin: range.end,
      });
      const nomina = rows.find((row) => row.semana_iso === req.query.semana_iso);
      if (!nomina) return next(Object.assign(new Error("Nomina no encontrada"), { status: 404, code: "NOT_FOUND" }));
      req.params.id = nomina.id;
      return controller.obtenerNominaPorId(req, res, next);
    }

    return next(Object.assign(new Error("nomina_id o semana_iso es obligatorio"), { status: 400, code: "BAD_REQUEST" }));
  } catch (error) {
    next(error);
  }
});

router.get("/semanas/borrador", requireAuth, requireRole("Propietario", "Tecnico"), controller.listarNominasBorrador);
router.patch("/semana/:id/detalles/:detalleId", requireAuth, nominaWriteLimiter, requireRole("Propietario", "Tecnico"), controller.definirMontoNominaDetalle);
router.post("/semana/:id/aprobar", requireAuth, nominaWriteLimiter, requireRole("Propietario"), controller.aprobarNomina);
router.get("/semana/:id/detalles/:detalleId/tareas", requireAuth, requireRole("Propietario", "Tecnico"), controller.obtenerDetalleActividades);
router.get("/historial", requireAuth, requireRole("Propietario", "Tecnico"), controller.listarNominas);
router.delete("/semana/:id", requireAuth, nominaWriteLimiter, requireRole("Propietario"), (req, _res, next) => {
  req.body = {
    ...req.body,
    motivo_anulacion: req.body?.motivo_anulacion || req.query?.motivo_anulacion || "Anulada desde compatibilidad legacy",
  };
  next();
}, controller.anularNomina);

router.post("/pagos", requireAuth, nominaWriteLimiter, requireRole("Propietario"), controller.registrarPagoNomina);
router.get("/:id", requireAuth, requireRole("Propietario", "Tecnico"), controller.obtenerNominaPorId);
router.get("/:id/detalles/:detalleId/actividades", requireAuth, requireRole("Propietario", "Tecnico"), controller.obtenerDetalleActividades);
router.patch("/:id/detalles/:detalleId", requireAuth, nominaWriteLimiter, requireRole("Propietario", "Tecnico"), controller.definirMontoNominaDetalle);
router.post("/:id/aprobar", requireAuth, nominaWriteLimiter, requireRole("Propietario"), controller.aprobarNomina);
router.post("/:id/anular", requireAuth, nominaWriteLimiter, requireRole("Propietario"), controller.anularNomina);

module.exports = router;
