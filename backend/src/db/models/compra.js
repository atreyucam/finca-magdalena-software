const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const Compra = sequelize.define(
    "Compra",
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      // Campo legacy opcional conservado por compatibilidad con reportes/documentos existentes.
      numero_factura: { type: DataTypes.STRING(80), allowNull: true },
      finca_id: { type: DataTypes.BIGINT, allowNull: false },
      proveedor_id: { type: DataTypes.BIGINT, allowNull: false },
      fecha: { type: DataTypes.DATEONLY, allowNull: false },
      forma_pago: {
        type: DataTypes.ENUM("EFECTIVO", "TRANSFERENCIA", "CREDITO"),
        allowNull: false,
      },
      // En Compras V2 subtotal es un espejo controlado de total para no romper compatibilidad legacy.
      subtotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: "0.00" },
      total: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: "0.00" },
      saldo_pendiente: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: "0.00" },
      estado: {
        type: DataTypes.ENUM("ACTIVA", "ANULADA"),
        allowNull: false,
        defaultValue: "ACTIVA",
      },
      observaciones: { type: DataTypes.TEXT, allowNull: true },
      creado_por: { type: DataTypes.BIGINT, allowNull: false },
      anulada_por: { type: DataTypes.BIGINT, allowNull: true },
      anulada_at: { type: DataTypes.DATE, allowNull: true },
      motivo_anulacion: { type: DataTypes.TEXT, allowNull: true },
      // Alias virtuales legacy: exponen nombres antiguos, pero el dominio real usa fecha/observaciones.
      fecha_compra: {
        type: DataTypes.VIRTUAL,
        get() {
          return this.getDataValue("fecha");
        },
        set(value) {
          this.setDataValue("fecha", value);
        },
      },
      observacion: {
        type: DataTypes.VIRTUAL,
        get() {
          return this.getDataValue("observaciones");
        },
        set(value) {
          this.setDataValue("observaciones", value);
        },
      },
      cuenta_por_pagar_pendiente: {
        type: DataTypes.VIRTUAL,
        get() {
          return this.getDataValue("forma_pago") === "CREDITO" && Number(this.getDataValue("saldo_pendiente") || 0) > 0;
        },
      },
    },
    {
      tableName: "compras",
      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",
      indexes: [
        { fields: ["proveedor_id"] },
        { fields: ["finca_id"] },
        { fields: ["fecha"] },
        { fields: ["forma_pago"] },
        { fields: ["estado"] },
        { fields: ["creado_por"] },
        { fields: ["anulada_por"] },
      ],
    }
  );

  return Compra;
};
