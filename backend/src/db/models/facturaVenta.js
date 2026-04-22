const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const FacturaVenta = sequelize.define(
    "FacturaVenta",
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      venta_id: { type: DataTypes.BIGINT, allowNull: false },
      total: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
      total_snapshot: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
      detalle_snapshot_json: {
        type: DataTypes.JSONB,
        allowNull: false,
        defaultValue: [],
      },
      forma_pago: {
        type: DataTypes.ENUM("EFECTIVO", "TRANSFERENCIA", "CREDITO"),
        allowNull: false,
      },
      fecha: { type: DataTypes.DATEONLY, allowNull: false },
      observaciones: { type: DataTypes.TEXT, allowNull: true },
    },
    {
      tableName: "facturas_venta",
      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",
      indexes: [
        { name: "facturas_venta_venta_id_uk", unique: true, fields: ["venta_id"] },
        { name: "facturas_venta_forma_pago_idx", fields: ["forma_pago"] },
        { name: "facturas_venta_fecha_idx", fields: ["fecha"] },
      ],
      validate: {
        totalValido() {
          const total = Number(this.total);
          if (!Number.isFinite(total) || total < 0) {
            throw new Error("total debe ser mayor o igual a 0");
          }
        },
        totalSnapshotValido() {
          const total = Number(this.total_snapshot);
          if (!Number.isFinite(total) || total < 0) {
            throw new Error("total_snapshot debe ser mayor o igual a 0");
          }
        },
      },
    }
  );

  return FacturaVenta;
};
