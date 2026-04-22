const { DataTypes } = require("sequelize");

module.exports = (sequelize) => {
  const VentaReclasificacion = sequelize.define(
    "VentaReclasificacion",
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      venta_id: { type: DataTypes.BIGINT, allowNull: false },
      lote_id: { type: DataTypes.BIGINT, allowNull: false },
      tipo_movimiento: {
        type: DataTypes.ENUM("DEVOLUCION", "MERMA"),
        allowNull: false,
      },
      origen_tipo: {
        type: DataTypes.ENUM("EXPORTACION", "NACIONAL"),
        allowNull: false,
      },
      destino_tipo: {
        type: DataTypes.ENUM("EXPORTACION", "NACIONAL", "RECHAZO"),
        allowNull: true,
      },
      gavetas: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
      observacion: { type: DataTypes.TEXT, allowNull: true },
    },
    {
      tableName: "venta_reclasificaciones",
      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",
      indexes: [
        { fields: ["venta_id"] },
        { fields: ["lote_id"] },
        { fields: ["tipo_movimiento"] },
      ],
      validate: {
        gavetasPositivas() {
          const n = Number(this.gavetas || 0);
          if (!Number.isFinite(n) || n <= 0) {
            throw new Error("gavetas debe ser mayor a 0");
          }
        },
        destinoConsistente() {
          if (this.tipo_movimiento === "MERMA" && this.destino_tipo !== null) {
            throw new Error("MERMA no debe tener destino_tipo");
          }
          if (this.tipo_movimiento === "DEVOLUCION" && !this.destino_tipo) {
            throw new Error("DEVOLUCION debe tener destino_tipo");
          }
        },
      },
    }
  );

  return VentaReclasificacion;
};
