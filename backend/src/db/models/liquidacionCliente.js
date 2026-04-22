const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const LiquidacionCliente = sequelize.define(
    "LiquidacionCliente",
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      venta_id: { type: DataTypes.BIGINT, allowNull: false },
      numero_recibo: { type: DataTypes.STRING(80), allowNull: false },
      tipo: {
        type: DataTypes.ENUM("EXPORTACION", "NACIONAL"),
        allowNull: false,
      },
      fecha: { type: DataTypes.DATEONLY, allowNull: false },
      observaciones: { type: DataTypes.TEXT, allowNull: true },
      consistencia_alerta: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      consistencia_alerta_mensaje: { type: DataTypes.TEXT, allowNull: true },
      consistencia_alerta_payload: { type: DataTypes.JSONB, allowNull: true },
    },
    {
      tableName: "liquidaciones_cliente",
      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",
      indexes: [
        { name: "liquidaciones_cliente_venta_id_uk", unique: true, fields: ["venta_id"] },
        { name: "liquidaciones_cliente_numero_recibo_uk", unique: true, fields: ["numero_recibo"] },
        { name: "liquidaciones_cliente_tipo_idx", fields: ["tipo"] },
        { name: "liquidaciones_cliente_fecha_idx", fields: ["fecha"] },
      ],
    }
  );

  return LiquidacionCliente;
};
