const { DataTypes } = require("sequelize");

function immutableUpdateError() {
  const error = new Error("Los pagos de compra son inmutables");
  error.status = 409;
  error.code = "IMMUTABLE_RESOURCE";
  throw error;
}

module.exports = (sequelize) => {
  const PagoCompra = sequelize.define(
    "PagoCompra",
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      compra_id: { type: DataTypes.BIGINT, allowNull: false },
      monto: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
      metodo_pago: {
        type: DataTypes.ENUM("EFECTIVO", "TRANSFERENCIA"),
        allowNull: false,
      },
      cuenta_id: { type: DataTypes.BIGINT, allowNull: false },
      fecha: { type: DataTypes.DATEONLY, allowNull: false },
      observaciones: { type: DataTypes.TEXT, allowNull: true },
    },
    {
      tableName: "pagos_compra",
      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",
      indexes: [
        { fields: ["compra_id", "fecha"] },
        { fields: ["cuenta_id"] },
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

  return PagoCompra;
};
