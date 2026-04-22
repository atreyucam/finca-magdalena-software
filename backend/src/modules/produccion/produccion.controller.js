const service = require("./produccion.service");

exports.obtenerStock = async (req, res, next) => {
  try {
    const data = await service.obtenerStockProduccion(req.query || {}, { currentUser: req.user });
    res.json(data);
  } catch (error) {
    next(error);
  }
};

exports.obtenerPorTarea = async (req, res, next) => {
  try {
    const data = await service.listarProduccionPorTarea(req.params.tareaId, { currentUser: req.user });
    res.json(data);
  } catch (error) {
    next(error);
  }
};

exports.reclasificar = async (req, res, next) => {
  try {
    const data = await service.reclasificarProduccion(req.user, req.body || {});
    res.status(201).json(data);
  } catch (error) {
    next(error);
  }
};

exports.registrarDevolucionVenta = async (req, res, next) => {
  try {
    const data = await service.registrarDevolucionDesdeVenta(req.user, req.body || {});
    res.status(201).json(data);
  } catch (error) {
    next(error);
  }
};
