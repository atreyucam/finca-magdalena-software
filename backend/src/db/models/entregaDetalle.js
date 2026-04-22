const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const EntregaDetalle = sequelize.define(
    "EntregaDetalle",
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      entrega_id: { type: DataTypes.BIGINT, allowNull: false },
      produccion_detalle_origen_id: { type: DataTypes.BIGINT, allowNull: false },
      lote_id: { type: DataTypes.BIGINT, allowNull: false },
      cantidad_gavetas: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
    },
    {
      tableName: "entrega_detalles",
      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",
      indexes: [
        { name: "entrega_detalles_entrega_id_idx", fields: ["entrega_id"] },
        { name: "entrega_detalles_origen_id_idx", fields: ["produccion_detalle_origen_id"] },
        { name: "entrega_detalles_lote_id_idx", fields: ["lote_id"] },
        {
          name: "entrega_detalles_entrega_origen_uk",
          unique: true,
          fields: ["entrega_id", "produccion_detalle_origen_id"],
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

  return EntregaDetalle;
};
