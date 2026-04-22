const service = require("./tesoreria.service");

exports.crearCuentaTesoreria = async (req, res, next) => {
  try {
    res.status(201).json(await service.crearCuentaTesoreria(req.body || {}));
  } catch (error) {
    next(error);
  }
};

exports.listarCuentasTesoreria = async (req, res, next) => {
  try {
    res.json(await service.listarCuentasTesoreria(req.query || {}));
  } catch (error) {
    next(error);
  }
};

exports.obtenerCuentaTesoreria = async (req, res, next) => {
  try {
    res.json(await service.obtenerCuentaTesoreria(req.params.id));
  } catch (error) {
    next(error);
  }
};

exports.listarMovimientosTesoreria = async (req, res, next) => {
  try {
    res.json(await service.listarMovimientosTesoreria(req.user, req.query || {}));
  } catch (error) {
    next(error);
  }
};

exports.obtenerTurnoCajaAbierto = async (req, res, next) => {
  try {
    res.json(await service.obtenerTurnoCajaAbierto(req.params.cuentaId));
  } catch (error) {
    next(error);
  }
};

exports.abrirTurnoCaja = async (req, res, next) => {
  try {
    res.status(201).json(await service.abrirTurnoCaja(req.user, req.params.cuentaId, req.body || {}));
  } catch (error) {
    next(error);
  }
};

exports.cerrarTurnoCaja = async (req, res, next) => {
  try {
    res.json(await service.cerrarTurnoCaja(req.user, req.params.cuentaId, req.body || {}));
  } catch (error) {
    next(error);
  }
};

exports.registrarCobroVenta = async (req, res, next) => {
  try {
    res.status(201).json(await service.registrarCobroVenta(req.user, req.params.ventaId, req.body || {}));
  } catch (error) {
    next(error);
  }
};

exports.obtenerCobrosVenta = async (req, res, next) => {
  try {
    res.json(await service.obtenerCobrosVenta(req.params.ventaId));
  } catch (error) {
    next(error);
  }
};

exports.registrarPagoCompra = async (req, res, next) => {
  try {
    res.status(201).json(await service.registrarPagoCompra(req.user, req.params.compraId, req.body || {}));
  } catch (error) {
    next(error);
  }
};

exports.obtenerPagosCompra = async (req, res, next) => {
  try {
    res.json(await service.obtenerPagosCompra(req.params.compraId));
  } catch (error) {
    next(error);
  }
};

exports.registrarPagoNomina = async (req, res, next) => {
  try {
    const nominaService = require("../nomina/nomina.service");
    res.status(201).json(await nominaService.registrarPagoNomina(req.user, {
      ...(req.body || {}),
      nomina_detalle_id: req.params.nominaDetalleId,
    }));
  } catch (error) {
    next(error);
  }
};

exports.obtenerPagosNomina = async (req, res, next) => {
  try {
    res.json(await service.obtenerPagosNomina(req.params.nominaDetalleId));
  } catch (error) {
    next(error);
  }
};

exports.registrarTransferencia = async (req, res, next) => {
  try {
    res.status(201).json(await service.registrarTransferencia(req.user, req.body || {}));
  } catch (error) {
    next(error);
  }
};

exports.registrarAjusteTesoreria = async (req, res, next) => {
  try {
    res.status(201).json(await service.registrarAjusteTesoreria(req.user, req.body || {}));
  } catch (error) {
    next(error);
  }
};
