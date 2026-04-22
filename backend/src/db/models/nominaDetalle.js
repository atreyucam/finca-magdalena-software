const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const NominaDetalle = sequelize.define(
    "NominaDetalle",
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      nomina_id: { type: DataTypes.BIGINT, allowNull: false },
      trabajador_id: { type: DataTypes.BIGINT, allowNull: false },
      total_actividades: { type: DataTypes.INTEGER, allowNull: false },
      resumen_actividades: {
        type: DataTypes.JSONB,
        allowNull: false,
        defaultValue: {},
      },
      monto_definido: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
      bonificaciones: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
        defaultValue: "0.00",
      },
      descuentos: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
        defaultValue: "0.00",
      },
      motivo_descuento: { type: DataTypes.TEXT, allowNull: true },
      total_neto: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
        defaultValue: "0.00",
      },
      estado: {
        type: DataTypes.ENUM("PENDIENTE", "APROBADO", "PAGADO"),
        allowNull: false,
        defaultValue: "PENDIENTE",
      },
    },
    {
      tableName: "nomina_detalles",
      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",
      indexes: [
        { unique: true, fields: ["nomina_id", "trabajador_id"] },
        { fields: ["trabajador_id"] },
        { fields: ["estado"] },
      ],
      validate: {
        evidenciaValida() {
          const totalActividades = Number(this.total_actividades);
          if (!Number.isInteger(totalActividades) || totalActividades < 1) {
            throw new Error("total_actividades debe ser mayor o igual a 1");
          }
        },
        montosValidos() {
          const montoDefinido = this.monto_definido == null ? null : Number(this.monto_definido);
          const bonificaciones = Number(this.bonificaciones);
          const descuentos = Number(this.descuentos);
          const totalNeto = Number(this.total_neto);

          if (montoDefinido != null && (!Number.isFinite(montoDefinido) || montoDefinido < 0)) {
            throw new Error("monto_definido debe ser mayor o igual a 0");
          }
          if (!Number.isFinite(bonificaciones) || bonificaciones < 0) {
            throw new Error("bonificaciones debe ser mayor o igual a 0");
          }
          if (!Number.isFinite(descuentos) || descuentos < 0) {
            throw new Error("descuentos debe ser mayor o igual a 0");
          }
          if (!Number.isFinite(totalNeto) || totalNeto < 0) {
            throw new Error("total_neto debe ser mayor o igual a 0");
          }
        },
      },
    }
  );

  return NominaDetalle;
};
