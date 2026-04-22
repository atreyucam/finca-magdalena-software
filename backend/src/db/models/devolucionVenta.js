const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const DevolucionVenta = sequelize.define(
    "DevolucionVenta",
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      venta_id: { type: DataTypes.BIGINT, allowNull: false },
      fecha: { type: DataTypes.DATEONLY, allowNull: false },
      motivo: { type: DataTypes.TEXT, allowNull: true },
      observaciones: { type: DataTypes.TEXT, allowNull: true },
    },
    {
      tableName: "devoluciones_venta",
      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",
      indexes: [
        { name: "devoluciones_venta_venta_id_idx", fields: ["venta_id"] },
        { name: "devoluciones_venta_fecha_idx", fields: ["fecha"] },
      ],
    }
  );

  return DevolucionVenta;
};
