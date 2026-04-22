const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const ProduccionMovimiento = sequelize.define(
    "ProduccionMovimiento",
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      produccion_detalle_origen_id: { type: DataTypes.BIGINT, allowNull: false },
      lote_id: { type: DataTypes.BIGINT, allowNull: false },
      clasificacion_origen: {
        type: DataTypes.ENUM("EXPORTACION", "NACIONAL", "RECHAZO"),
        allowNull: false,
      },
      clasificacion_destino: {
        type: DataTypes.ENUM("EXPORTACION", "NACIONAL", "RECHAZO"),
        allowNull: false,
      },
      cantidad: { type: DataTypes.DECIMAL(14, 3), allowNull: false },
      tipo_movimiento: {
        type: DataTypes.ENUM("RECLASIFICACION", "DEVOLUCION", "AJUSTE"),
        allowNull: false,
      },
      referencia_tipo: {
        type: DataTypes.ENUM("VENTA", "MANUAL", "SISTEMA"),
        allowNull: false,
      },
      referencia_id: { type: DataTypes.BIGINT, allowNull: true },
      usuario_id: { type: DataTypes.BIGINT, allowNull: true },
      fecha: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
      observacion: { type: DataTypes.TEXT, allowNull: true },
    },
    {
      tableName: "produccion_movimientos",
      timestamps: false,
      indexes: [
        { fields: ["produccion_detalle_origen_id"] },
        { fields: ["lote_id"] },
        { fields: ["tipo_movimiento"] },
        { fields: ["referencia_tipo", "referencia_id"] },
      ],
      validate: {
        cantidadPositiva() {
          const n = Number(this.cantidad || 0);
          if (!Number.isFinite(n) || n <= 0) {
            throw new Error("cantidad debe ser mayor a 0");
          }
        },
      },
    }
  );

  return ProduccionMovimiento;
};
