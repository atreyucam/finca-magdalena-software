const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const InventarioItem = sequelize.define('InventarioItem', {
    id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
    nombre: { type: DataTypes.STRING(200), allowNull: false },
    categoria: { type: DataTypes.ENUM('Insumo','Herramienta','Equipo'), allowNull: false, defaultValue: 'Insumo' },
    unidad_id: { type: DataTypes.BIGINT, allowNull: false }, // unidad base del stock
    stock_fisico: {
      type: DataTypes.DECIMAL(14,3),
      allowNull: false,
      defaultValue: '0.000',
      set(value) {
        const normalized = value ?? '0.000';
        this.setDataValue('stock_fisico', normalized);
        this.setDataValue('stock_actual', normalized);
      },
    },
    stock_reservado: { type: DataTypes.DECIMAL(14,3), allowNull: false, defaultValue: '0.000' },
    stock_actual: {
      type: DataTypes.DECIMAL(14,3),
      allowNull: false,
      defaultValue: '0.000',
      set(value) {
        const normalized = value ?? '0.000';
        this.setDataValue('stock_actual', normalized);
        if (this.getDataValue('stock_fisico') == null) {
          this.setDataValue('stock_fisico', normalized);
        }
      },
    },
    stock_minimo: { type: DataTypes.DECIMAL(14,3), allowNull: false, defaultValue: '0.000' },
    costo_promedio: { type: DataTypes.DECIMAL(14,4), allowNull: false, defaultValue: '0.0000' },
    activo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    meta: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} }, // ej. periodo_carencia_dias del producto
    stock_disponible: {
      type: DataTypes.VIRTUAL(DataTypes.DECIMAL(14,3), ['stock_fisico', 'stock_reservado']),
      get() {
        const fisico = Number(this.getDataValue('stock_fisico') ?? this.getDataValue('stock_actual') ?? 0);
        const reservado = Number(this.getDataValue('stock_reservado') ?? 0);
        return (fisico - reservado).toFixed(3);
      },
    },
    tipo: {
      type: DataTypes.VIRTUAL,
      get() {
        return this.getDataValue('categoria') === 'Insumo' ? 'INSUMO' : 'HERRAMIENTA';
      },
      set(value) {
        this.setDataValue('categoria', String(value || '').toUpperCase() === 'INSUMO' ? 'Insumo' : 'Herramienta');
      },
    },
    estado: {
      type: DataTypes.VIRTUAL,
      get() {
        return this.getDataValue('activo') ? 'ACTIVO' : 'INACTIVO';
      },
      set(value) {
        this.setDataValue('activo', String(value || '').toUpperCase() !== 'INACTIVO');
      },
    },
  }, {
    tableName: 'inventario_items',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    validate: {
      stockConsistente() {
        const fisico = Number(this.getDataValue('stock_fisico') ?? this.getDataValue('stock_actual') ?? 0);
        const reservado = Number(this.getDataValue('stock_reservado') ?? 0);

        if (fisico < 0) {
          throw new Error('stock_fisico no puede ser negativo');
        }
        if (reservado < 0) {
          throw new Error('stock_reservado no puede ser negativo');
        }
        if ((fisico - reservado) < 0) {
          throw new Error('stock_disponible no puede ser negativo');
        }
        if (Number(this.getDataValue('costo_promedio') ?? 0) < 0) {
          throw new Error('costo_promedio no puede ser negativo');
        }
      },
    },
    hooks: {
      beforeValidate(item) {
        if (item.getDataValue('stock_fisico') == null && item.getDataValue('stock_actual') != null) {
          item.setDataValue('stock_fisico', item.getDataValue('stock_actual'));
        }
        if (item.getDataValue('stock_actual') == null && item.getDataValue('stock_fisico') != null) {
          item.setDataValue('stock_actual', item.getDataValue('stock_fisico'));
        }
      },
    },
  });
  return InventarioItem;
};
