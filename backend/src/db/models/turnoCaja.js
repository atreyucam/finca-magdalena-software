const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const TurnoCaja = sequelize.define(
    "TurnoCaja",
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      cuenta_id: { type: DataTypes.BIGINT, allowNull: false },
      fecha_apertura: { type: DataTypes.DATE, allowNull: false },
      usuario_apertura: { type: DataTypes.BIGINT, allowNull: false },
      saldo_inicial: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
        defaultValue: "0.00",
      },
      fecha_cierre: { type: DataTypes.DATE, allowNull: true },
      usuario_cierre: { type: DataTypes.BIGINT, allowNull: true },
      saldo_final_esperado: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: true,
      },
      saldo_final_real: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: true,
      },
      diferencia: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: true,
      },
      observacion_cierre: { type: DataTypes.TEXT, allowNull: true },
      estado: {
        type: DataTypes.ENUM("ABIERTO", "CERRADO"),
        allowNull: false,
        defaultValue: "ABIERTO",
      },
    },
    {
      tableName: "turnos_caja",
      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",
      indexes: [
        { fields: ["cuenta_id"] },
        { fields: ["estado"] },
        { fields: ["fecha_apertura"] },
      ],
    }
  );

  return TurnoCaja;
};
