const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  // Compatibilidad técnica: la tabla histórica se mantiene como nomina_semanas,
  // pero esta entidad representa el dominio aprobado de Nomina.
  const NominaSemana = sequelize.define(
    "NominaSemana",
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      semana_iso: { type: DataTypes.STRING(10), allowNull: false },
      fecha_inicio: { type: DataTypes.DATEONLY, allowNull: false },
      fecha_fin: { type: DataTypes.DATEONLY, allowNull: false },
      estado: {
        type: DataTypes.ENUM("BORRADOR", "APROBADA", "PAGADA", "ANULADA"),
        allowNull: false,
        defaultValue: "BORRADOR",
      },
      total_nomina: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
        defaultValue: "0.00",
      },
      observaciones: { type: DataTypes.TEXT, allowNull: true },
      created_by: { type: DataTypes.BIGINT, allowNull: false },
      approved_by: { type: DataTypes.BIGINT, allowNull: true },
      anulada_by: { type: DataTypes.BIGINT, allowNull: true },
      motivo_anulacion: { type: DataTypes.TEXT, allowNull: true },
    },
    {
      tableName: "nomina_semanas",
      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",
      indexes: [
        { fields: ["semana_iso"] },
        { fields: ["fecha_inicio", "fecha_fin"] },
        { fields: ["estado"] },
      ],
      validate: {
        rangoCoherente() {
          if (!this.fecha_inicio || !this.fecha_fin) return;
          if (String(this.fecha_inicio) > String(this.fecha_fin)) {
            throw new Error("fecha_fin debe ser mayor o igual a fecha_inicio");
          }
        },
        totalNominaNoNegativo() {
          const total = Number(this.total_nomina);
          if (!Number.isFinite(total) || total < 0) {
            throw new Error("total_nomina debe ser mayor o igual a 0");
          }
        },
      },
    }
  );

  return NominaSemana;
};
