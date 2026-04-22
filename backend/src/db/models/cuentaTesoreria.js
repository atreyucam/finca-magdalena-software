const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const CuentaTesoreria = sequelize.define(
    "CuentaTesoreria",
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      nombre: { type: DataTypes.STRING(120), allowNull: false },
      tipo: {
        type: DataTypes.ENUM("CAJA", "BANCO"),
        allowNull: false,
      },
      saldo_actual: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
        defaultValue: "0.00",
      },
      estado: {
        type: DataTypes.ENUM("ACTIVA", "INACTIVA"),
        allowNull: false,
        defaultValue: "ACTIVA",
      },
    },
    {
      tableName: "cuentas_tesoreria",
      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",
      indexes: [
        { fields: ["tipo"] },
        { fields: ["estado"] },
      ],
      validate: {
        saldoNoNegativo() {
          const saldo = Number(this.saldo_actual);
          if (!Number.isFinite(saldo) || saldo < 0) {
            throw new Error("saldo_actual no puede ser negativo");
          }
        },
      },
    }
  );

  return CuentaTesoreria;
};
