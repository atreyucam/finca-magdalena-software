const { DataTypes } = require("sequelize");

function immutableUpdateError() {
  const error = new Error("Los movimientos de tesoreria son inmutables");
  error.status = 409;
  error.code = "IMMUTABLE_RESOURCE";
  throw error;
}

module.exports = (sequelize) => {
  const MovimientoTesoreria = sequelize.define(
    "MovimientoTesoreria",
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      cuenta_id: { type: DataTypes.BIGINT, allowNull: false },
      tipo: {
        type: DataTypes.ENUM("INGRESO", "SALIDA"),
        allowNull: false,
      },
      origen_tipo: {
        type: DataTypes.ENUM("VENTA", "COMPRA", "NOMINA", "AJUSTE", "TRANSFERENCIA"),
        allowNull: false,
      },
      origen_id: { type: DataTypes.BIGINT, allowNull: true },
      monto: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
      fecha: { type: DataTypes.DATEONLY, allowNull: false },
      observacion: { type: DataTypes.TEXT, allowNull: true },
      transferencia_id: { type: DataTypes.UUID, allowNull: true },
    },
    {
      tableName: "movimientos_tesoreria",
      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",
      indexes: [
        { fields: ["cuenta_id", "fecha"] },
        { fields: ["origen_tipo", "origen_id"] },
        { fields: ["transferencia_id"] },
      ],
      validate: {
        montoValido() {
          const monto = Number(this.monto);
          if (!Number.isFinite(monto) || monto <= 0) {
            throw new Error("monto debe ser mayor a 0");
          }
        },
      },
      hooks: {
        beforeUpdate: immutableUpdateError,
        beforeDestroy: immutableUpdateError,
        beforeBulkUpdate: immutableUpdateError,
        beforeBulkDestroy: immutableUpdateError,
      },
    }
  );

  return MovimientoTesoreria;
};
