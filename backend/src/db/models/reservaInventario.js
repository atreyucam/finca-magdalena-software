const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const ReservaInventario = sequelize.define('ReservaInventario', {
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
    item_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: { model: 'inventario_items', key: 'id' },
      onDelete: 'RESTRICT',
    },
    cantidad_solicitada: { type: DataTypes.DECIMAL(14,3), allowNull: false, defaultValue: '0.000' },
    cantidad_reservada: { type: DataTypes.DECIMAL(14,3), allowNull: false, defaultValue: '0.000' },
    cantidad_consumida: { type: DataTypes.DECIMAL(14,3), allowNull: false, defaultValue: '0.000' },
    cantidad_liberada: { type: DataTypes.DECIMAL(14,3), allowNull: false, defaultValue: '0.000' },
    estado: {
      type: DataTypes.ENUM('ACTIVA', 'PARCIAL', 'CONSUMIDA', 'LIBERADA', 'CANCELADA'),
      allowNull: false,
      defaultValue: 'ACTIVA',
    },
  }, {
    tableName: 'reserva_inventario',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [
      { fields: ['tarea_id'] },
      { fields: ['item_id'] },
    ],
    validate: {
      cantidadesNoNegativas() {
        const cantidadSolicitada = Number(this.cantidad_solicitada || 0);
        const cantidadReservada = Number(this.cantidad_reservada || 0);
        const cantidadConsumida = Number(this.cantidad_consumida || 0);
        const cantidadLiberada = Number(this.cantidad_liberada || 0);

        if ([cantidadSolicitada, cantidadReservada, cantidadConsumida, cantidadLiberada].some((n) => n < 0)) {
          throw new Error('Las cantidades de reserva no pueden ser negativas');
        }
        if (cantidadReservada > cantidadSolicitada) {
          throw new Error('cantidad_reservada no puede ser mayor que cantidad_solicitada');
        }
      },
    },
  });

  return ReservaInventario;
};
