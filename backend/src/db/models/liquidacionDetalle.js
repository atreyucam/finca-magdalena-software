const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const LiquidacionDetalle = sequelize.define(
    "LiquidacionDetalle",
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      liquidacion_id: { type: DataTypes.BIGINT, allowNull: false },
      clasificacion: { type: DataTypes.STRING(30), allowNull: false },
      kilos: { type: DataTypes.DECIMAL(14, 3), allowNull: false },
      precio_unitario: { type: DataTypes.DECIMAL(14, 4), allowNull: false },
      total: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    },
    {
      tableName: "liquidacion_detalles",
      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",
      indexes: [
        { name: "liquidacion_detalles_liquidacion_id_idx", fields: ["liquidacion_id"] },
        {
          name: "liquidacion_detalles_liquidacion_clasificacion_uk",
          unique: true,
          fields: ["liquidacion_id", "clasificacion"],
        },
      ],
      validate: {
        kilosPositivos() {
          const kilos = Number(this.kilos || 0);
          if (!Number.isFinite(kilos) || kilos <= 0) {
            throw new Error("kilos debe ser mayor a 0");
          }
        },
        precioValido() {
          const precio = Number(this.precio_unitario);
          if (!Number.isFinite(precio) || precio < 0) {
            throw new Error("precio_unitario debe ser mayor o igual a 0");
          }
        },
        totalValido() {
          const total = Number(this.total);
          if (!Number.isFinite(total) || total < 0) {
            throw new Error("total debe ser mayor o igual a 0");
          }
        },
      },
    }
  );

  return LiquidacionDetalle;
};
