const service = require("./proveedores.service");

exports.crearProveedor = async (req, res, next) => {
  try {
    const created = await service.crearProveedor(req.body || {});
    res.status(201).json(created);
  } catch (error) {
    next(error);
  }
};

exports.listarProveedores = async (req, res, next) => {
  try {
    const data = await service.listarProveedores(req.query || {});
    res.json(data);
  } catch (error) {
    next(error);
  }
};

exports.obtenerProveedor = async (req, res, next) => {
  try {
    const data = await service.obtenerProveedor(req.params.id);
    res.json(data);
  } catch (error) {
    next(error);
  }
};

exports.editarProveedor = async (req, res, next) => {
  try {
    const data = await service.editarProveedor(req.params.id, req.body || {});
    res.json(data);
  } catch (error) {
    next(error);
  }
};

exports.desactivarProveedor = async (req, res, next) => {
  try {
    const data = await service.desactivarProveedor(req.params.id);
    res.json(data);
  } catch (error) {
    next(error);
  }
};

exports.eliminarProveedor = async (req, res, next) => {
  try {
    const data = await service.eliminarProveedor(req.params.id);
    res.json(data);
  } catch (error) {
    next(error);
  }
};
