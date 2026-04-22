const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const Produccion = sequelize.define(
    "Produccion",
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      tarea_id: { type: DataTypes.BIGINT, allowNull: false },
      lote_id: { type: DataTypes.BIGINT, allowNull: false },
      fecha: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
      estado: {
        type: DataTypes.ENUM("ACTIVA", "AJUSTADA"),
        allowNull: false,
        defaultValue: "ACTIVA",
      },
      created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    },
    {
      tableName: "producciones",
      timestamps: false,
      indexes: [
        { fields: ["tarea_id"] },
        { fields: ["lote_id"] },
        { unique: true, fields: ["tarea_id", "lote_id"] },
        { fields: ["estado"] },
      ],
    }
  );

  return Produccion;
};
