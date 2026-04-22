const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const EntregaVenta = sequelize.define(
    "EntregaVenta",
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      venta_id: { type: DataTypes.BIGINT, allowNull: false },
      fecha: { type: DataTypes.DATEONLY, allowNull: false },
      observaciones: { type: DataTypes.TEXT, allowNull: true },
    },
    {
      tableName: "entregas_venta",
      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",
      indexes: [
        { name: "entregas_venta_venta_id_uk", unique: true, fields: ["venta_id"] },
        { name: "entregas_venta_fecha_idx", fields: ["fecha"] },
      ],
    }
  );

  return EntregaVenta;
};
