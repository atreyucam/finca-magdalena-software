// backend/src/db/index.js
const { Sequelize } = require('sequelize');
const { config } = require('../config/env');
const { applyInventarioV2SchemaGuards } = require('./inventarioV2.schema');
const { applyComprasV2SchemaGuards } = require('./comprasV2.schema');
const { applyProduccionV2SchemaGuards } = require('./produccionV2.schema');
const { applyVentasV3SchemaGuards } = require('./ventasV3.schema');
const { applyTesoreriaSchemaGuards } = require('./tesoreria.schema');
const { applyCoreStructureSchemaGuards } = require('./coreStructure.schema');

// ===== Models Imports =====
// Core & Usuarios
const RoleModel                 = require('./models/role');
const UsuarioModel              = require('./models/usuario');
const UsuarioFincaModel         = require('./models/usuarioFinca');
const NotificacionModel         = require('./models/notificacion');
const ProveedorModel            = require('./models/proveedor');
const CompraModel               = require('./models/compra');
const CompraDetalleModel        = require('./models/compraDetalle');
const ClienteModel              = require('./models/cliente');
const VentaModel                = require('./models/venta');
const VentaDetalleModel         = require('./models/ventaDetalle');
const VentaOrigenModel          = require('./models/ventaOrigen');
const VentaReclasificacionModel = require('./models/ventaReclasificacion');
const EntregaVentaModel         = require('./models/entregaVenta');
const EntregaDetalleModel       = require('./models/entregaDetalle');
const LiquidacionClienteModel   = require('./models/liquidacionCliente');
const LiquidacionDetalleModel   = require('./models/liquidacionDetalle');
const DevolucionVentaModel      = require('./models/devolucionVenta');
const DevolucionDetalleModel    = require('./models/devolucionDetalle');
const FacturaVentaModel         = require('./models/facturaVenta');
const ProduccionModel           = require('./models/produccion');
const ProduccionDetalleModel    = require('./models/produccionDetalle');
const ProduccionMovimientoModel = require('./models/produccionMovimiento');

// Gestión Agronómica (Contexto)
const LoteModel                 = require('./models/lote');
const CosechaModel              = require('./models/cosecha');
const PeriodoCosechaModel       = require('./models/periodoCosecha');
const TipoActividadModel        = require('./models/tipoActividad');

// Tareas (El núcleo unificado)
const TareaModel                = require('./models/tarea');
const TareaAsignacionModel      = require('./models/tareaAsignacion');
const TareaEstadoModel          = require('./models/tareaEstado');
const TareaItemModel            = require('./models/tareaItems');
const NovedadModel              = require('./models/novedad');

// Inventario (Optimizado: 4 Modelos)
const UnidadModel               = require('./models/unidad');
const InventarioItemModel       = require('./models/inventarioItem');
const InventarioLoteModel       = require('./models/inventarioLote');
const InventarioMovimientoModel = require('./models/inventarioMovimiento');
const ReservaInventarioModel    = require('./models/reservaInventario');
const ConsumoInventarioModel    = require('./models/consumoInventario');
const HerramientaPrestamoModel  = require('./models/herramientaPrestamo');

// Pagos
const NominaSemanaModel         = require('./models/nominaSemana');
const NominaDetalleModel        = require('./models/nominaDetalle');
const CuentaTesoreriaModel      = require('./models/cuentaTesoreria');
const MovimientoTesoreriaModel  = require('./models/movimientoTesoreria');
const TurnoCajaModel            = require('./models/turnoCaja');
const PagoCompraModel           = require('./models/pagoCompra');
const PagoNominaModel           = require('./models/pagoNomina');
const CobroVentaModel           = require('./models/cobroVenta');


const FincaModel = require('./models/finca');

// ===== Sequelize Instance =====
const sequelize = new Sequelize(
  config.db.name,
  config.db.user,
  config.db.pass,
  {
    host: config.db.host,
    port: config.db.port,
    dialect: 'postgres',
    logging: config.env === 'development' ? console.log : false,
    pool: {
      max: 5,
      min: 0,
      acquire: 30000,
      idle: 10000
    }
  }
);

const sequelizeSyncBase = sequelize.sync.bind(sequelize);
sequelize.sync = async function syncWithInventarioV2Guards(options = {}) {
  const result = await sequelizeSyncBase(options);
  await applyInventarioV2SchemaGuards(sequelize);
  await applyComprasV2SchemaGuards(sequelize);
  await applyProduccionV2SchemaGuards(sequelize);
  await applyVentasV3SchemaGuards(sequelize);
  await applyTesoreriaSchemaGuards(sequelize);
  await applyCoreStructureSchemaGuards(sequelize);
  return result;
};

// ===== Init Models =====
const models = {};
models.Sequelize = Sequelize;

// 1. Instanciar Modelos
models.Role = RoleModel(sequelize);
models.Usuario = UsuarioModel(sequelize);
models.UsuarioFinca = UsuarioFincaModel(sequelize);
models.Notificacion = NotificacionModel(sequelize);
models.Proveedor = ProveedorModel(sequelize);
models.Compra = CompraModel(sequelize);
models.CompraDetalle = CompraDetalleModel(sequelize);
models.Cliente = ClienteModel(sequelize);
models.Venta = VentaModel(sequelize);
models.VentaDetalle = VentaDetalleModel(sequelize);
models.VentaOrigen = VentaOrigenModel(sequelize);
models.VentaReclasificacion = VentaReclasificacionModel(sequelize);
models.EntregaVenta = EntregaVentaModel(sequelize);
models.EntregaDetalle = EntregaDetalleModel(sequelize);
models.LiquidacionCliente = LiquidacionClienteModel(sequelize);
models.LiquidacionDetalle = LiquidacionDetalleModel(sequelize);
models.DevolucionVenta = DevolucionVentaModel(sequelize);
models.DevolucionDetalle = DevolucionDetalleModel(sequelize);
models.FacturaVenta = FacturaVentaModel(sequelize);
models.Produccion = ProduccionModel(sequelize);
models.ProduccionDetalle = ProduccionDetalleModel(sequelize);
models.ProduccionMovimiento = ProduccionMovimientoModel(sequelize);

models.Lote = LoteModel(sequelize);
models.Cosecha = CosechaModel(sequelize);
models.PeriodoCosecha = PeriodoCosechaModel(sequelize);
models.TipoActividad = TipoActividadModel(sequelize);

models.Tarea = TareaModel(sequelize);
models.TareaAsignacion = TareaAsignacionModel(sequelize);
models.TareaEstado = TareaEstadoModel(sequelize);
models.TareaItem = TareaItemModel(sequelize);
models.Novedad = NovedadModel(sequelize);

models.Unidad = UnidadModel(sequelize);
models.InventarioItem = InventarioItemModel(sequelize);
models.InventarioLote = InventarioLoteModel(sequelize);
models.InventarioMovimiento = InventarioMovimientoModel(sequelize);
models.ReservaInventario = ReservaInventarioModel(sequelize);
models.ConsumoInventario = ConsumoInventarioModel(sequelize);
models.HerramientaPrestamo = HerramientaPrestamoModel(sequelize);

models.NominaSemana = NominaSemanaModel(sequelize);
models.NominaDetalle = NominaDetalleModel(sequelize);
// Alias de dominio: Nomina es la entidad aprobada; NominaSemana se conserva por compatibilidad técnica.
models.Nomina = models.NominaSemana;
models.CuentaTesoreria = CuentaTesoreriaModel(sequelize);
models.MovimientoTesoreria = MovimientoTesoreriaModel(sequelize);
models.TurnoCaja = TurnoCajaModel(sequelize);
models.PagoCompra = PagoCompraModel(sequelize);
models.PagoNomina = PagoNominaModel(sequelize);
models.CobroVenta = CobroVentaModel(sequelize);
models.Finca = FincaModel(sequelize);


// 2. Definir Asociaciones

// --- Usuarios & Roles ---
models.Role.hasMany(models.Usuario, { foreignKey: 'role_id' });
models.Usuario.belongsTo(models.Role, { foreignKey: 'role_id' });
models.Usuario.hasMany(models.UsuarioFinca, { foreignKey: 'usuario_id', as: 'fincaAssignments' });
models.UsuarioFinca.belongsTo(models.Usuario, { foreignKey: 'usuario_id', as: 'usuario' });

// --- Notificaciones ---
models.Usuario.hasMany(models.Notificacion, { foreignKey: 'usuario_id', as: 'notificaciones' });
models.Notificacion.belongsTo(models.Usuario, { foreignKey: 'usuario_id', as: 'usuario' });

// --- Proveedores / Compras ---
models.Proveedor.hasMany(models.Compra, { foreignKey: 'proveedor_id', as: 'compras' });
models.Compra.belongsTo(models.Proveedor, { foreignKey: 'proveedor_id', as: 'proveedor' });
models.Usuario.hasMany(models.Compra, { foreignKey: 'creado_por', as: 'comprasCreadas' });
models.Compra.belongsTo(models.Usuario, { foreignKey: 'creado_por', as: 'creador' });
models.Usuario.hasMany(models.Compra, { foreignKey: 'anulada_por', as: 'comprasAnuladas' });
models.Compra.belongsTo(models.Usuario, { foreignKey: 'anulada_por', as: 'anulador' });
models.Compra.hasMany(models.CompraDetalle, { foreignKey: 'compra_id', as: 'detalles', onDelete: 'CASCADE' });
models.CompraDetalle.belongsTo(models.Compra, { foreignKey: 'compra_id' });
models.InventarioItem.hasMany(models.CompraDetalle, { foreignKey: 'inventario_item_id', as: 'compraDetalles' });
models.CompraDetalle.belongsTo(models.InventarioItem, { foreignKey: 'inventario_item_id', as: 'item' });
models.Compra.hasMany(models.PagoCompra, { foreignKey: 'compra_id', as: 'pagos' });
models.PagoCompra.belongsTo(models.Compra, { foreignKey: 'compra_id', as: 'compra' });

// --- Clientes / Ventas ---
models.Cliente.hasMany(models.Venta, { foreignKey: 'cliente_id', as: 'ventas' });
models.Venta.belongsTo(models.Cliente, { foreignKey: 'cliente_id', as: 'cliente' });
models.Lote.hasMany(models.Venta, { foreignKey: 'lote_id', as: 'ventas' });
models.Venta.belongsTo(models.Lote, { foreignKey: 'lote_id', as: 'lote' });
models.Usuario.hasMany(models.Venta, { foreignKey: 'creado_por', as: 'ventasCreadas' });
models.Venta.belongsTo(models.Usuario, { foreignKey: 'creado_por', as: 'creador' });
models.Usuario.hasMany(models.Venta, { foreignKey: 'liquidado_por', as: 'ventasLiquidadas' });
models.Venta.belongsTo(models.Usuario, { foreignKey: 'liquidado_por', as: 'liquidador' });
models.Usuario.hasMany(models.Venta, { foreignKey: 'pagado_por', as: 'ventasPagadas' });
models.Venta.belongsTo(models.Usuario, { foreignKey: 'pagado_por', as: 'pagador' });
models.Venta.hasMany(models.VentaDetalle, { foreignKey: 'venta_id', as: 'detalles', onDelete: 'CASCADE' });
models.VentaDetalle.belongsTo(models.Venta, { foreignKey: 'venta_id' });
models.Venta.hasMany(models.VentaOrigen, { foreignKey: 'venta_id', as: 'origenes', onDelete: 'CASCADE' });
models.VentaOrigen.belongsTo(models.Venta, { foreignKey: 'venta_id' });
models.Lote.hasMany(models.VentaOrigen, { foreignKey: 'lote_id', as: 'ventaOrigenes' });
models.VentaOrigen.belongsTo(models.Lote, { foreignKey: 'lote_id', as: 'lote' });
models.Venta.hasMany(models.VentaReclasificacion, { foreignKey: 'venta_id', as: 'reclasificaciones', onDelete: 'CASCADE' });
models.VentaReclasificacion.belongsTo(models.Venta, { foreignKey: 'venta_id' });
models.Lote.hasMany(models.VentaReclasificacion, { foreignKey: 'lote_id', as: 'ventaReclasificaciones' });
models.VentaReclasificacion.belongsTo(models.Lote, { foreignKey: 'lote_id', as: 'lote' });
models.Venta.hasOne(models.EntregaVenta, { foreignKey: 'venta_id', as: 'entrega', onDelete: 'CASCADE' });
models.EntregaVenta.belongsTo(models.Venta, { foreignKey: 'venta_id', as: 'venta' });
models.EntregaVenta.hasMany(models.EntregaDetalle, { foreignKey: 'entrega_id', as: 'detalles', onDelete: 'CASCADE' });
models.EntregaDetalle.belongsTo(models.EntregaVenta, { foreignKey: 'entrega_id', as: 'entrega' });
models.Lote.hasMany(models.EntregaDetalle, { foreignKey: 'lote_id', as: 'entregasVenta' });
models.EntregaDetalle.belongsTo(models.Lote, { foreignKey: 'lote_id', as: 'lote' });
models.Venta.hasOne(models.LiquidacionCliente, { foreignKey: 'venta_id', as: 'liquidacion', onDelete: 'CASCADE' });
models.LiquidacionCliente.belongsTo(models.Venta, { foreignKey: 'venta_id', as: 'venta' });
models.LiquidacionCliente.hasMany(models.LiquidacionDetalle, { foreignKey: 'liquidacion_id', as: 'detalles', onDelete: 'CASCADE' });
models.LiquidacionDetalle.belongsTo(models.LiquidacionCliente, { foreignKey: 'liquidacion_id', as: 'liquidacion' });
models.Venta.hasMany(models.DevolucionVenta, { foreignKey: 'venta_id', as: 'devoluciones', onDelete: 'CASCADE' });
models.DevolucionVenta.belongsTo(models.Venta, { foreignKey: 'venta_id', as: 'venta' });
models.DevolucionVenta.hasMany(models.DevolucionDetalle, { foreignKey: 'devolucion_id', as: 'detalles', onDelete: 'CASCADE' });
models.DevolucionDetalle.belongsTo(models.DevolucionVenta, { foreignKey: 'devolucion_id', as: 'devolucion' });
models.EntregaDetalle.hasMany(models.DevolucionDetalle, { foreignKey: 'entrega_detalle_id', as: 'devoluciones' });
models.DevolucionDetalle.belongsTo(models.EntregaDetalle, { foreignKey: 'entrega_detalle_id', as: 'entregaDetalle' });
models.Venta.hasOne(models.FacturaVenta, { foreignKey: 'venta_id', as: 'factura', onDelete: 'CASCADE' });
models.FacturaVenta.belongsTo(models.Venta, { foreignKey: 'venta_id', as: 'venta' });
models.Venta.hasMany(models.CobroVenta, { foreignKey: 'venta_id', as: 'cobros' });
models.CobroVenta.belongsTo(models.Venta, { foreignKey: 'venta_id', as: 'venta' });

// --- Produccion ---
models.Tarea.hasMany(models.Produccion, { foreignKey: 'tarea_id', as: 'producciones', onDelete: 'RESTRICT' });
models.Produccion.belongsTo(models.Tarea, { foreignKey: 'tarea_id', as: 'tarea' });
models.Lote.hasMany(models.Produccion, { foreignKey: 'lote_id', as: 'producciones' });
models.Produccion.belongsTo(models.Lote, { foreignKey: 'lote_id', as: 'lote' });
models.Produccion.hasMany(models.ProduccionDetalle, { foreignKey: 'produccion_id', as: 'detalles', onDelete: 'CASCADE' });
models.ProduccionDetalle.belongsTo(models.Produccion, { foreignKey: 'produccion_id', as: 'produccion' });
models.ProduccionDetalle.hasMany(models.ProduccionMovimiento, { foreignKey: 'produccion_detalle_origen_id', as: 'movimientos' });
models.ProduccionMovimiento.belongsTo(models.ProduccionDetalle, { foreignKey: 'produccion_detalle_origen_id', as: 'detalleOrigen' });
models.ProduccionDetalle.hasMany(models.EntregaDetalle, { foreignKey: 'produccion_detalle_origen_id', as: 'entregasDetalleVenta' });
models.EntregaDetalle.belongsTo(models.ProduccionDetalle, { foreignKey: 'produccion_detalle_origen_id', as: 'detalleOrigen' });
models.ProduccionDetalle.hasMany(models.DevolucionDetalle, { foreignKey: 'produccion_detalle_origen_id', as: 'devolucionesDetalleVenta' });
models.DevolucionDetalle.belongsTo(models.ProduccionDetalle, { foreignKey: 'produccion_detalle_origen_id', as: 'detalleOrigen' });
models.Lote.hasMany(models.ProduccionMovimiento, { foreignKey: 'lote_id', as: 'movimientosProduccionDestino' });
models.ProduccionMovimiento.belongsTo(models.Lote, { foreignKey: 'lote_id', as: 'loteDestino' });
models.Usuario.hasMany(models.ProduccionMovimiento, { foreignKey: 'usuario_id', as: 'movimientosProduccion' });
models.ProduccionMovimiento.belongsTo(models.Usuario, { foreignKey: 'usuario_id', as: 'usuario' });

// --- Contexto Agrícola (Cosechas/Lotes) ---
models.Cosecha.hasMany(models.PeriodoCosecha, { foreignKey: 'cosecha_id' });
models.PeriodoCosecha.belongsTo(models.Cosecha, { foreignKey: 'cosecha_id' });

models.Cosecha.hasMany(models.Tarea, { foreignKey: 'cosecha_id' });
models.Tarea.belongsTo(models.Cosecha, { foreignKey: 'cosecha_id' });

models.PeriodoCosecha.hasMany(models.Tarea, { foreignKey: 'periodo_id' });
models.Tarea.belongsTo(models.PeriodoCosecha, { foreignKey: 'periodo_id' });

models.Lote.hasMany(models.Tarea, { foreignKey: 'lote_id' });
models.Tarea.belongsTo(models.Lote, { foreignKey: 'lote_id' });

// --- Tareas (Core) ---
models.TipoActividad.hasMany(models.Tarea, { foreignKey: 'tipo_id' });
models.Tarea.belongsTo(models.TipoActividad, { foreignKey: 'tipo_id' });

models.Usuario.hasMany(models.Tarea, { as: 'TareasCreadas', foreignKey: 'creador_id' });
models.Tarea.belongsTo(models.Usuario, { as: 'Creador', foreignKey: 'creador_id' });

// Asignaciones (M:N explícita)
models.Tarea.hasMany(models.TareaAsignacion, { foreignKey: 'tarea_id', onDelete: 'CASCADE' });
models.TareaAsignacion.belongsTo(models.Tarea, { foreignKey: 'tarea_id' });
models.Usuario.hasMany(models.TareaAsignacion, { foreignKey: 'usuario_id' });
models.TareaAsignacion.belongsTo(models.Usuario, { foreignKey: 'usuario_id' });

// Estados (Traza de auditoría)
models.Tarea.hasMany(models.TareaEstado, { foreignKey: 'tarea_id', onDelete: 'CASCADE' });
models.TareaEstado.belongsTo(models.Tarea, { foreignKey: 'tarea_id' });
models.Usuario.hasMany(models.TareaEstado, { foreignKey: 'usuario_id' });
models.TareaEstado.belongsTo(models.Usuario, { foreignKey: 'usuario_id' });

// Novedades
models.Tarea.hasMany(models.Novedad, { foreignKey: 'tarea_id', onDelete: 'CASCADE' });
models.Novedad.belongsTo(models.Tarea, { foreignKey: 'tarea_id' });
models.Usuario.hasMany(models.Novedad, { foreignKey: 'autor_id' });
models.Novedad.belongsTo(models.Usuario, { foreignKey: 'autor_id' });

// Tarea Items (Consumo de recursos en tareas)
models.Tarea.hasMany(models.TareaItem, { foreignKey: 'tarea_id', onDelete: 'CASCADE' });
models.TareaItem.belongsTo(models.Tarea, { foreignKey: 'tarea_id' });
models.InventarioItem.hasMany(models.TareaItem, { foreignKey: 'item_id' });
models.TareaItem.belongsTo(models.InventarioItem, { foreignKey: 'item_id' });
models.Unidad.hasMany(models.TareaItem, { foreignKey: 'unidad_id' });
models.TareaItem.belongsTo(models.Unidad, { foreignKey: 'unidad_id' });

// --- Inventario ---
models.Unidad.hasMany(models.InventarioItem, { foreignKey: 'unidad_id' });
models.InventarioItem.belongsTo(models.Unidad, { foreignKey: 'unidad_id' });

// Lotes (Trazabilidad FEFO)
models.InventarioItem.hasMany(models.InventarioLote, { foreignKey: 'item_id', as: 'Lotes' });
models.InventarioLote.belongsTo(models.InventarioItem, { foreignKey: 'item_id' });

// Movimientos
models.InventarioItem.hasMany(models.InventarioMovimiento, { foreignKey: 'item_id' });
models.InventarioMovimiento.belongsTo(models.InventarioItem, { foreignKey: 'item_id' });
models.Unidad.hasMany(models.InventarioMovimiento, { foreignKey: 'unidad_id' });
models.InventarioMovimiento.belongsTo(models.Unidad, { foreignKey: 'unidad_id' });
models.InventarioLote.hasMany(models.InventarioMovimiento, { foreignKey: 'lote_id' });
models.InventarioMovimiento.belongsTo(models.InventarioLote, { foreignKey: 'lote_id' });
models.Usuario.hasMany(models.InventarioMovimiento, { foreignKey: 'usuario_id', as: 'movimientosInventario' });
models.InventarioMovimiento.belongsTo(models.Usuario, { foreignKey: 'usuario_id', as: 'usuario' });

// Reservas
models.Tarea.hasMany(models.ReservaInventario, { foreignKey: 'tarea_id', as: 'reservasInventario', onDelete: 'CASCADE' });
models.ReservaInventario.belongsTo(models.Tarea, { foreignKey: 'tarea_id', as: 'tarea' });
models.TareaItem.hasMany(models.ReservaInventario, { foreignKey: 'tarea_item_id', as: 'reservasInventario' });
models.ReservaInventario.belongsTo(models.TareaItem, { foreignKey: 'tarea_item_id', as: 'tareaItem' });
models.InventarioItem.hasMany(models.ReservaInventario, { foreignKey: 'item_id', as: 'reservasInventario' });
models.ReservaInventario.belongsTo(models.InventarioItem, { foreignKey: 'item_id', as: 'item' });

// Consumos
models.Tarea.hasMany(models.ConsumoInventario, { foreignKey: 'tarea_id', as: 'consumosInventario', onDelete: 'CASCADE' });
models.ConsumoInventario.belongsTo(models.Tarea, { foreignKey: 'tarea_id', as: 'tarea' });
models.TareaItem.hasMany(models.ConsumoInventario, { foreignKey: 'tarea_item_id', as: 'consumosInventario' });
models.ConsumoInventario.belongsTo(models.TareaItem, { foreignKey: 'tarea_item_id', as: 'tareaItem' });
models.ReservaInventario.hasOne(models.ConsumoInventario, { foreignKey: 'reserva_id', as: 'consumo' });
models.ConsumoInventario.belongsTo(models.ReservaInventario, { foreignKey: 'reserva_id', as: 'reserva' });
models.InventarioItem.hasMany(models.ConsumoInventario, { foreignKey: 'item_id', as: 'consumosInventario' });
models.ConsumoInventario.belongsTo(models.InventarioItem, { foreignKey: 'item_id', as: 'item' });

// Préstamos
models.InventarioItem.hasMany(models.HerramientaPrestamo, { foreignKey: 'item_id' });
models.HerramientaPrestamo.belongsTo(models.InventarioItem, { foreignKey: 'item_id' });
models.Usuario.hasMany(models.HerramientaPrestamo, { foreignKey: 'usuario_id' });
models.HerramientaPrestamo.belongsTo(models.Usuario, { foreignKey: 'usuario_id' });

// --- Nómina ---
models.NominaSemana.hasMany(models.NominaDetalle, { foreignKey: 'nomina_id', as: 'detalles', onDelete: 'CASCADE' });
models.NominaDetalle.belongsTo(models.NominaSemana, { foreignKey: 'nomina_id', as: 'nomina' });
models.Usuario.hasMany(models.NominaDetalle, { foreignKey: 'trabajador_id', as: 'nominasTrabajador' });
models.NominaDetalle.belongsTo(models.Usuario, { as: 'Trabajador', foreignKey: 'trabajador_id' });
models.NominaDetalle.hasMany(models.PagoNomina, { foreignKey: 'nomina_detalle_id', as: 'pagos' });
models.PagoNomina.belongsTo(models.NominaDetalle, { foreignKey: 'nomina_detalle_id', as: 'nominaDetalle' });
models.Usuario.hasMany(models.NominaSemana, { as: 'nominasCreadas', foreignKey: 'created_by' });
models.NominaSemana.belongsTo(models.Usuario, { as: 'Creador', foreignKey: 'created_by' });
models.Usuario.hasMany(models.NominaSemana, { as: 'nominasAprobadas', foreignKey: 'approved_by' });
models.NominaSemana.belongsTo(models.Usuario, { as: 'Aprobador', foreignKey: 'approved_by' });
models.Usuario.hasMany(models.NominaSemana, { as: 'nominasAnuladas', foreignKey: 'anulada_by' });
models.NominaSemana.belongsTo(models.Usuario, { as: 'Anulador', foreignKey: 'anulada_by' });

// --- Tesorería ---
models.CuentaTesoreria.hasMany(models.MovimientoTesoreria, { foreignKey: 'cuenta_id', as: 'movimientos' });
models.MovimientoTesoreria.belongsTo(models.CuentaTesoreria, { foreignKey: 'cuenta_id', as: 'cuenta' });
models.CuentaTesoreria.hasMany(models.TurnoCaja, { foreignKey: 'cuenta_id', as: 'turnos' });
models.TurnoCaja.belongsTo(models.CuentaTesoreria, { foreignKey: 'cuenta_id', as: 'cuenta' });
models.Usuario.hasMany(models.TurnoCaja, { foreignKey: 'usuario_apertura', as: 'turnosAbiertosPorUsuario' });
models.TurnoCaja.belongsTo(models.Usuario, { foreignKey: 'usuario_apertura', as: 'usuarioApertura' });
models.Usuario.hasMany(models.TurnoCaja, { foreignKey: 'usuario_cierre', as: 'turnosCerradosPorUsuario' });
models.TurnoCaja.belongsTo(models.Usuario, { foreignKey: 'usuario_cierre', as: 'usuarioCierre' });
models.CuentaTesoreria.hasMany(models.PagoCompra, { foreignKey: 'cuenta_id', as: 'pagosCompra' });
models.PagoCompra.belongsTo(models.CuentaTesoreria, { foreignKey: 'cuenta_id', as: 'cuenta' });
models.CuentaTesoreria.hasMany(models.PagoNomina, { foreignKey: 'cuenta_id', as: 'pagosNomina' });
models.PagoNomina.belongsTo(models.CuentaTesoreria, { foreignKey: 'cuenta_id', as: 'cuenta' });
models.CuentaTesoreria.hasMany(models.CobroVenta, { foreignKey: 'cuenta_id', as: 'cobrosVenta' });
models.CobroVenta.belongsTo(models.CuentaTesoreria, { foreignKey: 'cuenta_id', as: 'cuenta' });

models.Finca.hasMany(models.Lote, { foreignKey: 'finca_id', as: 'lotes' });
models.Lote.belongsTo(models.Finca, { foreignKey: 'finca_id', as: 'finca' });
models.Finca.hasMany(models.UsuarioFinca, { foreignKey: 'finca_id', as: 'usuarioAssignments' });
models.UsuarioFinca.belongsTo(models.Finca, { foreignKey: 'finca_id', as: 'finca' });
models.Usuario.belongsToMany(models.Finca, {
  through: models.UsuarioFinca,
  foreignKey: 'usuario_id',
  otherKey: 'finca_id',
  as: 'fincas',
});
models.Finca.belongsToMany(models.Usuario, {
  through: models.UsuarioFinca,
  foreignKey: 'finca_id',
  otherKey: 'usuario_id',
  as: 'usuarios',
});

// ✅ AGREGA ESTAS DOS LÍNEAS AQUÍ:
models.Finca.hasMany(models.Cosecha, { foreignKey: 'finca_id', as: 'cosechas' });
models.Cosecha.belongsTo(models.Finca, { foreignKey: 'finca_id' }); // Sin alias para que coincida con tu service
// ====================
models.Finca.hasMany(models.Compra, { foreignKey: 'finca_id', as: 'compras' });
models.Compra.belongsTo(models.Finca, { foreignKey: 'finca_id', as: 'finca' });
models.Finca.hasMany(models.Venta, { foreignKey: 'finca_id', as: 'ventas' });
models.Venta.belongsTo(models.Finca, { foreignKey: 'finca_id', as: 'finca' });

// Helpers de DB
async function connect() {
  try {
    await sequelize.authenticate();
    console.log('✅ Conexión DB establecida correctamente.');
  } catch (error) {
    console.error("❌ No se pudo conectar a la DB. Abortando arranque.", {
      host: config.db.host,
      port: config.db.port,
      database: config.db.name,
      error: error.message,
    });
    process.exit(1);
  }
}

async function sync(options = {}) {
  const syncOptions = Object.keys(options).length ? options : { alter: true };
  await sequelize.sync(syncOptions);
  console.log('✅ Modelos sincronizados con la DB.');
}

async function seed() {
  const runSeed = require('./seeders');
  await runSeed(models);
} 

module.exports = {
  sequelize,
  models,
  connect,
  sync,
  seed,
  ...models
};
