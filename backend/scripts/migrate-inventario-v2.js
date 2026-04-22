const db = require("../src/db");
const { applyInventarioV2SchemaGuards } = require("../src/db/inventarioV2.schema");

const TABLES = Object.freeze({
  inventarioItems: "inventario_items",
  inventarioMovimientos: "inventario_movimientos",
  tareas: "tareas",
  tareaItems: "tarea_items",
  usuarios: "usuarios",
  reservaInventario: "reserva_inventario",
  consumoInventario: "consumo_inventario",
});

async function hasTable(queryInterface, tableName) {
  try {
    await queryInterface.describeTable(tableName);
    return true;
  } catch (_error) {
    return false;
  }
}

async function hasColumn(queryInterface, tableName, columnName) {
  const table = await queryInterface.describeTable(tableName);
  return Object.prototype.hasOwnProperty.call(table, columnName);
}

async function ensureColumn(queryInterface, tableName, columnName, definition) {
  if (!(await hasColumn(queryInterface, tableName, columnName))) {
    await queryInterface.addColumn(tableName, columnName, definition);
  }
}

async function ensureInventarioItems({ queryInterface, sequelize, DataTypes }) {
  await ensureColumn(queryInterface, TABLES.inventarioItems, "stock_fisico", {
    type: DataTypes.DECIMAL(14, 3),
    allowNull: false,
    defaultValue: "0.000",
  });
  await ensureColumn(queryInterface, TABLES.inventarioItems, "stock_reservado", {
    type: DataTypes.DECIMAL(14, 3),
    allowNull: false,
    defaultValue: "0.000",
  });

  await sequelize.query(`
    UPDATE ${TABLES.inventarioItems}
    SET
      stock_fisico = COALESCE(stock_fisico, stock_actual, 0),
      stock_actual = COALESCE(stock_actual, stock_fisico, 0),
      stock_reservado = COALESCE(stock_reservado, 0)
  `);
}

async function ensureInventarioMovimientos({ queryInterface, sequelize, DataTypes }) {
  await ensureColumn(queryInterface, TABLES.inventarioMovimientos, "tipo_movimiento", {
    type: DataTypes.STRING(40),
    allowNull: false,
    defaultValue: "AJUSTE",
  });
  await ensureColumn(queryInterface, TABLES.inventarioMovimientos, "stock_antes", {
    type: DataTypes.DECIMAL(14, 3),
    allowNull: false,
    defaultValue: "0.000",
  });
  await ensureColumn(queryInterface, TABLES.inventarioMovimientos, "stock_despues", {
    type: DataTypes.DECIMAL(14, 3),
    allowNull: false,
    defaultValue: "0.000",
  });
  await ensureColumn(queryInterface, TABLES.inventarioMovimientos, "origen_tipo", {
    type: DataTypes.STRING(50),
    allowNull: true,
  });
  await ensureColumn(queryInterface, TABLES.inventarioMovimientos, "origen_id", {
    type: DataTypes.BIGINT,
    allowNull: true,
  });
  await ensureColumn(queryInterface, TABLES.inventarioMovimientos, "usuario_id", {
    type: DataTypes.BIGINT,
    allowNull: true,
  });
  await ensureColumn(queryInterface, TABLES.inventarioMovimientos, "observacion", {
    type: DataTypes.TEXT,
    allowNull: true,
  });

  await sequelize.query(`
    UPDATE ${TABLES.inventarioMovimientos}
    SET
      tipo_movimiento = CASE
        WHEN tipo IN ('ENTRADA', 'ENTRADA_COMPRA') THEN 'INGRESO'
        WHEN tipo = 'SALIDA' THEN 'CONSUMO'
        WHEN tipo = 'BAJA' THEN 'MERMA'
        WHEN tipo = 'PRESTAMO_SALIDA' THEN 'ASIGNACION_HERRAMIENTA'
        WHEN tipo = 'PRESTAMO_DEVUELTA' THEN 'DEVOLUCION_HERRAMIENTA'
        ELSE 'AJUSTE'
      END,
      stock_despues = COALESCE(stock_despues, stock_resultante, 0),
      stock_antes = CASE
        WHEN tipo IN ('ENTRADA', 'ENTRADA_COMPRA', 'AJUSTE_ENTRADA')
          THEN COALESCE(stock_resultante, 0) - COALESCE(cantidad_en_base, 0)
        WHEN tipo IN ('SALIDA', 'AJUSTE_SALIDA', 'BAJA')
          THEN COALESCE(stock_resultante, 0) + COALESCE(cantidad_en_base, 0)
        ELSE COALESCE(stock_resultante, 0)
      END,
      origen_tipo = COALESCE(origen_tipo, referencia->>'origen_tipo', referencia->>'referencia_tipo'),
      origen_id = COALESCE(origen_id, NULLIF(referencia->>'origen_id', '')::BIGINT, NULLIF(referencia->>'referencia_id', '')::BIGINT),
      usuario_id = COALESCE(usuario_id, NULLIF(referencia->>'usuario_id', '')::BIGINT),
      observacion = COALESCE(observacion, motivo)
  `);
}

async function ensureReservaInventarioTable({ queryInterface, sequelize, DataTypes }) {
  if (await hasTable(queryInterface, TABLES.reservaInventario)) return;

  await queryInterface.createTable(TABLES.reservaInventario, {
    id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true, allowNull: false },
    tarea_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: { model: TABLES.tareas, key: "id" },
      onDelete: "CASCADE",
    },
    tarea_item_id: {
      type: DataTypes.BIGINT,
      allowNull: true,
      references: { model: TABLES.tareaItems, key: "id" },
      onDelete: "SET NULL",
    },
    item_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: { model: TABLES.inventarioItems, key: "id" },
      onDelete: "RESTRICT",
    },
    cantidad_solicitada: { type: DataTypes.DECIMAL(14, 3), allowNull: false, defaultValue: "0.000" },
    cantidad_reservada: { type: DataTypes.DECIMAL(14, 3), allowNull: false, defaultValue: "0.000" },
    cantidad_consumida: { type: DataTypes.DECIMAL(14, 3), allowNull: false, defaultValue: "0.000" },
    cantidad_liberada: { type: DataTypes.DECIMAL(14, 3), allowNull: false, defaultValue: "0.000" },
    estado: {
      type: DataTypes.ENUM("ACTIVA", "PARCIAL", "CONSUMIDA", "LIBERADA", "CANCELADA"),
      allowNull: false,
      defaultValue: "ACTIVA",
    },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: sequelize.literal("NOW()") },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: sequelize.literal("NOW()") },
  });

  await queryInterface.addIndex(TABLES.reservaInventario, ["tarea_id"], { name: "reserva_inventario_tarea_idx" });
  await queryInterface.addIndex(TABLES.reservaInventario, ["item_id"], { name: "reserva_inventario_item_idx" });
  await queryInterface.addIndex(TABLES.reservaInventario, ["tarea_id", "tarea_item_id", "item_id"], {
    unique: true,
    name: "reserva_inventario_tarea_item_unique",
  });
}

async function ensureConsumoInventarioTable({ queryInterface, sequelize, DataTypes }) {
  if (await hasTable(queryInterface, TABLES.consumoInventario)) return;

  await queryInterface.createTable(TABLES.consumoInventario, {
    id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true, allowNull: false },
    tarea_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: { model: TABLES.tareas, key: "id" },
      onDelete: "CASCADE",
    },
    tarea_item_id: {
      type: DataTypes.BIGINT,
      allowNull: true,
      references: { model: TABLES.tareaItems, key: "id" },
      onDelete: "SET NULL",
    },
    reserva_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: { model: TABLES.reservaInventario, key: "id" },
      onDelete: "CASCADE",
    },
    item_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: { model: TABLES.inventarioItems, key: "id" },
      onDelete: "RESTRICT",
    },
    cantidad_registrada: { type: DataTypes.DECIMAL(14, 3), allowNull: false, defaultValue: "0.000" },
    cantidad_confirmada: { type: DataTypes.DECIMAL(14, 3), allowNull: false, defaultValue: "0.000" },
    estado: {
      type: DataTypes.ENUM("REGISTRADO", "CONFIRMADO", "RECHAZADO"),
      allowNull: false,
      defaultValue: "REGISTRADO",
    },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: sequelize.literal("NOW()") },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: sequelize.literal("NOW()") },
  });

  await queryInterface.addIndex(TABLES.consumoInventario, ["tarea_id"], { name: "consumo_inventario_tarea_idx" });
  await queryInterface.addIndex(TABLES.consumoInventario, ["reserva_id"], {
    unique: true,
    name: "consumo_inventario_reserva_unique",
  });
}

async function run() {
  await db.connect();
  const { sequelize } = db;
  const queryInterface = sequelize.getQueryInterface();
  const { DataTypes } = require("sequelize");

  await ensureInventarioItems({ queryInterface, sequelize, DataTypes });
  await ensureInventarioMovimientos({ queryInterface, sequelize, DataTypes });
  await ensureReservaInventarioTable({ queryInterface, sequelize, DataTypes });
  await ensureConsumoInventarioTable({ queryInterface, sequelize, DataTypes });
  await applyInventarioV2SchemaGuards(sequelize);

  console.log("[inventario-v2] Migración aplicada correctamente.");
  await sequelize.close();
}

if (require.main === module) {
  run().catch((error) => {
    console.error("[inventario-v2] Error en migración:", error?.message || error);
    process.exit(1);
  });
}

module.exports = {
  TABLES,
  hasTable,
  hasColumn,
  ensureInventarioItems,
  ensureInventarioMovimientos,
  ensureReservaInventarioTable,
  ensureConsumoInventarioTable,
  run,
};
