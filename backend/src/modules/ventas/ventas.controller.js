const service = require("./ventas.service");

exports.crearVentaBorrador = async (req, res, next) => {
  try {
    const data = await service.crearVentaBorrador(req.user, req.body || {});
    res.status(201).json(data);
  } catch (error) {
    next(error);
  }
};

exports.listarVentas = async (req, res, next) => {
  try {
    const data = await service.listarVentas(req.user, req.query || {});
    res.json(data);
  } catch (error) {
    next(error);
  }
};

exports.obtenerVenta = async (req, res, next) => {
  try {
    const data = await service.obtenerVenta(req.user, req.params.id);
    res.json(data);
  } catch (error) {
    next(error);
  }
};

exports.registrarEntregaVenta = async (req, res, next) => {
  try {
    const data = await service.registrarEntregaVenta(req.user, req.params.id, req.body || {});
    res.status(201).json(data);
  } catch (error) {
    next(error);
  }
};

exports.registrarLiquidacionCliente = async (req, res, next) => {
  try {
    const data = await service.registrarLiquidacionCliente(req.user, req.params.id, req.body || {});
    res.status(201).json(data);
  } catch (error) {
    next(error);
  }
};

exports.registrarFacturaVenta = async (req, res, next) => {
  try {
    const data = await service.registrarFacturaVenta(req.user, req.params.id, req.body || {});
    res.status(201).json(data);
  } catch (error) {
    next(error);
  }
};

exports.registrarDevolucionVenta = async (req, res, next) => {
  try {
    const data = await service.registrarDevolucionVenta(req.user, req.params.id, req.body || {});
    res.status(201).json(data);
  } catch (error) {
    next(error);
  }
};

exports.cerrarVenta = async (req, res, next) => {
  try {
    const data = await service.cerrarVenta(req.user, req.params.id);
    res.json(data);
  } catch (error) {
    next(error);
  }
};

exports.anularVenta = async (req, res, next) => {
  try {
    const data = await service.anularVenta(req.user, req.params.id);
    res.json(data);
  } catch (error) {
    next(error);
  }
};

exports.obtenerDisponibilidadLote = async (req, res, next) => {
  try {
    const data = await service.obtenerDisponibilidadLote(req.user, req.params.loteId);
    res.json(data);
  } catch (error) {
    next(error);
  }
};
