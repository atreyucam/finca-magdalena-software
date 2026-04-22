const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const ProduccionDetalle = sequelize.define(
    "ProduccionDetalle",
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      produccion_id: { type: DataTypes.BIGINT, allowNull: false },
      clasificacion: {
        type: DataTypes.ENUM("EXPORTACION", "NACIONAL", "RECHAZO"),
        allowNull: false,
      },
      cantidad: { type: DataTypes.DECIMAL(14, 3), allowNull: false },
      unidad: { type: DataTypes.STRING(30), allowNull: false },
      created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    },
    {
      tableName: "produccion_detalles",
      timestamps: false,
      indexes: [
        { fields: ["produccion_id"] },
        { fields: ["clasificacion"] },
        { unique: true, fields: ["produccion_id", "clasificacion"] },
      ],
      validate: {
        cantidadPositiva() {
          const n = Number(this.cantidad || 0);
          if (!Number.isFinite(n) || n <= 0) {
            throw new Error("cantidad debe ser mayor a 0");
          }
        },
      },
    }
  );

  return ProduccionDetalle;
};
