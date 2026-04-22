const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const UsuarioFinca = sequelize.define(
    "UsuarioFinca",
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      usuario_id: { type: DataTypes.BIGINT, allowNull: false },
      finca_id: { type: DataTypes.BIGINT, allowNull: false },
      estado: {
        type: DataTypes.ENUM("ACTIVA", "INACTIVA"),
        allowNull: false,
        defaultValue: "ACTIVA",
      },
    },
    {
      tableName: "usuarios_fincas",
      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",
      indexes: [
        { unique: true, fields: ["usuario_id", "finca_id"] },
        { fields: ["usuario_id", "estado"] },
        { fields: ["finca_id", "estado"] },
      ],
    }
  );

  return UsuarioFinca;
};
