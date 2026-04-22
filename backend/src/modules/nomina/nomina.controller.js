const service = require("./nomina.service");

exports.generarNominaSemanal = async (req, res, next) => {
  try {
    res.status(201).json(await service.generarNominaSemanal(req.user, req.body || {}));
  } catch (error) {
    next(error);
  }
};

exports.obtenerNominaPorId = async (req, res, next) => {
  try {
    res.json(await service.obtenerNominaPorId(req.user, req.params.id));
  } catch (error) {
    next(error);
  }
};

exports.listarNominas = async (req, res, next) => {
  try {
    res.json(await service.listarNominas(req.user, req.query || {}));
  } catch (error) {
    next(error);
  }
};

exports.definirMontoNominaDetalle = async (req, res, next) => {
  try {
    res.json(
      await service.definirMontoNominaDetalle(req.user, {
        ...req.body,
        nomina_detalle_id: req.params.detalleId ?? req.body?.nomina_detalle_id,
      })
    );
  } catch (error) {
    next(error);
  }
};

exports.aprobarNomina = async (req, res, next) => {
  try {
    res.json(await service.aprobarNomina(req.user, req.params.id));
  } catch (error) {
    next(error);
  }
};

exports.registrarPagoNomina = async (req, res, next) => {
  try {
    res.status(201).json(await service.registrarPagoNomina(req.user, req.body || {}));
  } catch (error) {
    next(error);
  }
};

exports.anularNomina = async (req, res, next) => {
  try {
    res.json(await service.anularNomina(req.user, req.params.id, req.body || {}));
  } catch (error) {
    next(error);
  }
};

exports.obtenerDetalleActividades = async (req, res, next) => {
  try {
    res.json(await service.obtenerDetalleActividades(req.user, req.params.id, req.params.detalleId));
  } catch (error) {
    next(error);
  }
};

exports.listarNominasBorrador = async (_req, res, next) => {
  try {
    res.json(await service.listarNominasBorrador());
  } catch (error) {
    next(error);
  }
};

exports.misRecibos = async (req, res, next) => {
  try {
    res.json(await service.misRecibos(req.user));
  } catch (error) {
    next(error);
  }
};
