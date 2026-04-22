const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const VentaOrigen = sequelize.define(
    "VentaOrigen",
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      venta_id: { type: DataTypes.BIGINT, allowNull: false },
      lote_id: { type: DataTypes.BIGINT, allowNull: false },
      tipo_origen: {
        type: DataTypes.ENUM("EXPORTACION", "NACIONAL"),
        allowNull: false,
      },
      gavetas_entregadas: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
    },
    {
      tableName: "venta_origenes",
      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",
      indexes: [
        { fields: ["venta_id"] },
        { fields: ["lote_id"] },
        { unique: true, fields: ["venta_id", "lote_id"] },
      ],
      validate: {
        gavetasPositivas() {
          const n = Number(this.gavetas_entregadas || 0);
          if (!Number.isFinite(n) || n <= 0) {
            throw new Error("gavetas_entregadas debe ser mayor a 0");
          }
        },
      },
    }
  );

  return VentaOrigen;
};
