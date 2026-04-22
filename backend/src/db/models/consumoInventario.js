const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const ConsumoInventario = sequelize.define('ConsumoInventario', {
    id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
    tarea_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: { model: 'tareas', key: 'id' },
      onDelete: 'CASCADE',
    },
    tarea_item_id: {
      type: DataTypes.BIGINT,
      allowNull: true,
      references: { model: 'tarea_items', key: 'id' },
      onDelete: 'SET NULL',
    },
    reserva_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: { model: 'reserva_inventario', key: 'id' },
      onDelete: 'CASCADE',
    },
    item_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: { model: 'inventario_items', key: 'id' },
      onDelete: 'RESTRICT',
    },
    cantidad_registrada: { type: DataTypes.DECIMAL(14,3), allowNull: false, defaultValue: '0.000' },
    cantidad_confirmada: { type: DataTypes.DECIMAL(14,3), allowNull: false, defaultValue: '0.000' },
    estado: {
      type: DataTypes.ENUM('REGISTRADO', 'CONFIRMADO', 'RECHAZADO'),
      allowNull: false,
      defaultValue: 'REGISTRADO',
    },
  }, {
    tableName: 'consumo_inventario',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [
      { fields: ['tarea_id'] },
      { fields: ['reserva_id'] },
      { unique: true, fields: ['reserva_id'], name: 'consumo_inventario_reserva_unique' },
    ],
    validate: {
      cantidadesNoNegativas() {
        const cantidadRegistrada = Number(this.cantidad_registrada || 0);
        const cantidadConfirmada = Number(this.cantidad_confirmada || 0);

        if (cantidadRegistrada < 0 || cantidadConfirmada < 0) {
          throw new Error('Las cantidades de consumo no pueden ser negativas');
        }
      },
    },
  });

  return ConsumoInventario;
};
