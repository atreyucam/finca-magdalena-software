const service = require('./fincas.service');

exports.crearFinca = async (req, res, next) => {
  try {
    const out = await service.crearFinca(req.user, req.body);
    res.status(201).json(out);
  } catch (err) { next(err); }
};

exports.listarFincas = async (req, res, next) => {
  try {
    const out = await service.listarFincas(req.user);
    res.json(out);
  } catch (err) { next(err); }
};

exports.obtenerFinca = async (req, res, next) => {
  try {
    const out = await service.obtenerFinca(req.user, +req.params.id);
    res.json(out);
  } catch (err) { next(err); }
};

exports.editarFinca = async (req, res, next) => {
  try {
    const out = await service.editarFinca(req.user, +req.params.id, req.body);
    res.json(out);
  } catch (err) { next(err); }
};

exports.cambiarEstadoFinca = async (req, res, next) => {
  try {
    const out = await service.cambiarEstadoFinca(req.user, +req.params.id, req.body);
    res.json(out);
  } catch (err) { next(err); }
};

// backend/src/modules/fincas/fincas.controller.js

exports.obtenerContexto = async (req, res, next) => {
  try {
    const { id } = req.params;
    const out = await service.obtenerContexto(req.user, +id);
    res.json(out);
  } catch (err) {
    next(err);
  }
};
