const { DataTypes } = require('sequelize');
const { MOVIMIENTO_TIPOS_CONTROLADOS } = require('../inventarioV2.schema');

module.exports = (sequelize) => {
  const InventarioMovimiento = sequelize.define('InventarioMovimiento', {
    id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
    item_id: { type: DataTypes.BIGINT, allowNull: false },
    lote_id: { type: DataTypes.BIGINT, allowNull: true, comment: 'Opcional pero recomendado para trazabilidad estricta' },
    tipo_movimiento: {
      type: DataTypes.STRING(40),
      allowNull: false,
      defaultValue: 'AJUSTE',
    },
    tipo: {
      type: DataTypes.ENUM(
        'ENTRADA','SALIDA',
        'ENTRADA_COMPRA',
        'AJUSTE_ENTRADA','AJUSTE_SALIDA',
        'PRESTAMO_SALIDA','PRESTAMO_DEVUELTA',
        'BAJA'
      ),
      allowNull: false
    },
    cantidad: { type: DataTypes.DECIMAL(14,3), allowNull: false },    // en unidad declarada
    unidad_id: { type: DataTypes.BIGINT, allowNull: false },
    factor_a_unidad_base: { type: DataTypes.DECIMAL(20,8), allowNull: false },
    cantidad_en_base: { type: DataTypes.DECIMAL(14,3), allowNull: false },
    stock_antes: { type: DataTypes.DECIMAL(14,3), allowNull: false, defaultValue: '0.000' },
    stock_despues: { type: DataTypes.DECIMAL(14,3), allowNull: false, defaultValue: '0.000' },
    stock_resultante: { type: DataTypes.DECIMAL(14,3), allowNull: false },
    origen_tipo: { type: DataTypes.STRING(50), allowNull: true },
    origen_id: { type: DataTypes.BIGINT, allowNull: true },
    usuario_id: { type: DataTypes.BIGINT, allowNull: true },
    fecha: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    observacion: { type: DataTypes.TEXT, allowNull: true },
    motivo: { type: DataTypes.TEXT },
    referencia: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} } // {tarea_id, usuario_id, prestamo_id}
  }, {
    tableName: 'inventario_movimientos',
    timestamps: false,
    validate: {
      tipoMovimientoValido() {
        if (!MOVIMIENTO_TIPOS_CONTROLADOS.includes(this.tipo_movimiento)) {
          throw new Error(`tipo_movimiento inválido: ${this.tipo_movimiento}`);
        }
      },
    },
    indexes: [
      { fields: ['item_id','fecha'] },
      { fields: ['origen_tipo', 'origen_id'] },
      { fields: ['tipo_movimiento'] },
    ]
  });
  return InventarioMovimiento;
};
