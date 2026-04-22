const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const DevolucionDetalle = sequelize.define(
    "DevolucionDetalle",
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      devolucion_id: { type: DataTypes.BIGINT, allowNull: false },
      entrega_detalle_id: { type: DataTypes.BIGINT, allowNull: false },
      produccion_detalle_origen_id: { type: DataTypes.BIGINT, allowNull: false },
      clasificacion_origen: {
        type: DataTypes.ENUM("EXPORTACION", "NACIONAL"),
        allowNull: false,
      },
      clasificacion_destino: {
        type: DataTypes.ENUM("NACIONAL", "RECHAZO"),
        allowNull: false,
      },
      cantidad_gavetas: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
    },
    {
      tableName: "devolucion_detalles",
      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",
      indexes: [
        { name: "devolucion_detalles_devolucion_id_idx", fields: ["devolucion_id"] },
        { name: "devolucion_detalles_entrega_detalle_id_idx", fields: ["entrega_detalle_id"] },
        { name: "devolucion_detalles_origen_id_idx", fields: ["produccion_detalle_origen_id"] },
        {
          name: "devolucion_detalles_ruta_uk",
          unique: true,
          fields: [
            "devolucion_id",
            "entrega_detalle_id",
            "produccion_detalle_origen_id",
            "clasificacion_origen",
            "clasificacion_destino",
          ],
        },
      ],
      validate: {
        cantidadPositiva() {
          const cantidad = Number(this.cantidad_gavetas || 0);
          if (!Number.isFinite(cantidad) || cantidad <= 0) {
            throw new Error("cantidad_gavetas debe ser mayor a 0");
          }
        },
      },
    }
  );

  return DevolucionDetalle;
};
