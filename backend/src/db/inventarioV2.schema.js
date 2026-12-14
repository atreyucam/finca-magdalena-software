const MOVIMIENTO_TIPOS_CONTROLADOS = Object.freeze([
  "INGRESO",
  "CONSUMO",
  "AJUSTE",
  "MERMA",
  "TRANSFERENCIA",
  "ASIGNACION_HERRAMIENTA",
  "DEVOLUCION_HERRAMIENTA",
]);

async function tableExists(sequelize, tableName) {
  const [rows] = await sequelize.query(
    `
      SELECT 1
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = :tableName
      LIMIT 1
    `,
    { replacements: { tableName } }
  );
  return rows.length > 0;
}

async function constraintExists(sequelize, tableName, constraintName) {
  const [rows] = await sequelize.query(
    `
      SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public'
        AND t.relname = :tableName
        AND c.conname = :constraintName
      LIMIT 1
    `,
    { replacements: { tableName, constraintName } }
  );
  return rows.length > 0;
}

async function indexExists(sequelize, tableName, indexName) {
  const [rows] = await sequelize.query(
    `
      SELECT 1
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename = :tableName
        AND indexname = :indexName
      LIMIT 1
    `,
    { replacements: { tableName, indexName } }
  );
  return rows.length > 0;
}

async function addCheckConstraint(sequelize, tableName, constraintName, expressionSql) {
  if (await constraintExists(sequelize, tableName, constraintName)) return;
  await sequelize.query(
    `ALTER TABLE "${tableName}" ADD CONSTRAINT "${constraintName}" CHECK (${expressionSql})`
  );
}

async function dropConstraintIfExists(sequelize, tableName, constraintName) {
  if (!(await constraintExists(sequelize, tableName, constraintName))) return;
  await sequelize.query(`ALTER TABLE "${tableName}" DROP CONSTRAINT "${constraintName}"`);
}

async function dropIndexIfExists(sequelize, indexName) {
  await sequelize.query(`DROP INDEX IF EXISTS "${indexName}"`);
}

async function ensureInventarioItemsConstraints(sequelize) {
  const tableName = "inventario_items";
  if (!(await tableExists(sequelize, tableName))) return;

  // Normaliza legado: evita caída al aplicar constraint nuevo sobre filas históricas.
  await sequelize.query(`
    UPDATE "${tableName}"
    SET "stock_actual" = "stock_fisico"
    WHERE "stock_actual" IS DISTINCT FROM "stock_fisico"
  `);

  await addCheckConstraint(sequelize, tableName, "inventario_items_stock_fisico_non_negative_chk", `"stock_fisico" >= 0`);
  await addCheckConstraint(sequelize, tableName, "inventario_items_stock_reservado_non_negative_chk", `"stock_reservado" >= 0`);
  await addCheckConstraint(sequelize, tableName, "inventario_items_stock_actual_non_negative_chk", `"stock_actual" >= 0`);
  await addCheckConstraint(sequelize, tableName, "inventario_items_costo_promedio_non_negative_chk", `"costo_promedio" >= 0`);
  await addCheckConstraint(sequelize, tableName, "inventario_items_stock_reserved_le_physical_chk", `"stock_reservado" <= "stock_fisico"`);
  await addCheckConstraint(sequelize, tableName, "inventario_items_stock_actual_matches_physical_chk", `"stock_actual" = "stock_fisico"`);
}

async function ensureReservaInventarioConstraints(sequelize) {
  const tableName = "reserva_inventario";
  if (!(await tableExists(sequelize, tableName))) return;

  await addCheckConstraint(sequelize, tableName, "reserva_inventario_quantities_non_negative_chk", `
    "cantidad_solicitada" >= 0
    AND "cantidad_reservada" >= 0
    AND "cantidad_consumida" >= 0
    AND "cantidad_liberada" >= 0
  `);
  await addCheckConstraint(sequelize, tableName, "reserva_inventario_reserved_le_requested_chk", `"cantidad_reservada" <= "cantidad_solicitada"`);
  await addCheckConstraint(sequelize, tableName, "reserva_inventario_consumed_released_le_reserved_chk", `("cantidad_consumida" + "cantidad_liberada") <= "cantidad_reservada"`);
}

async function ensureConsumoInventarioConstraints(sequelize) {
  const tableName = "consumo_inventario";
  if (!(await tableExists(sequelize, tableName))) return;

  await addCheckConstraint(sequelize, tableName, "consumo_inventario_quantities_non_negative_chk", `
    "cantidad_registrada" >= 0
    AND "cantidad_confirmada" >= 0
  `);
}

async function ensureInventarioMovimientosConstraints(sequelize) {
  const tableName = "inventario_movimientos";
  if (!(await tableExists(sequelize, tableName))) return;

  const allowedTypes = MOVIMIENTO_TIPOS_CONTROLADOS.map((value) => `'${value}'`).join(", ");
  await addCheckConstraint(
    sequelize,
    tableName,
    "inventario_movimientos_tipo_movimiento_catalog_chk",
    `"tipo_movimiento" IN (${allowedTypes})`
  );
}

async function ensureInventarioItemNombreUniqueIndex(sequelize) {
  const tableName = "inventario_items";
  if (!(await tableExists(sequelize, tableName))) return;

  const [duplicates] = await sequelize.query(
    `
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename = :tableName
        AND indexname LIKE 'inventario_items_nombre_key%'
    `,
    { replacements: { tableName } }
  );

  for (const row of duplicates) {
    await dropConstraintIfExists(sequelize, tableName, row.indexname);
    await dropIndexIfExists(sequelize, row.indexname);
  }

  if (!(await indexExists(sequelize, tableName, "inventario_items_nombre_unique"))) {
    await sequelize.query(`CREATE UNIQUE INDEX "inventario_items_nombre_unique" ON "${tableName}" ("nombre")`);
  }
}

async function ensureReservaInventarioUniqueIndex(sequelize) {
  const tableName = "reserva_inventario";
  if (!(await tableExists(sequelize, tableName))) return;

  await dropConstraintIfExists(sequelize, tableName, "reserva_inventario_tarea_item_unique");
  await dropIndexIfExists(sequelize, "reserva_inventario_tarea_item_unique");

  if (!(await indexExists(sequelize, tableName, "reserva_inventario_tarea_item_unique_expr"))) {
    await sequelize.query(`
      CREATE UNIQUE INDEX "reserva_inventario_tarea_item_unique_expr"
      ON "${tableName}" ("tarea_id", (COALESCE("tarea_item_id", 0)), "item_id")
    `);
  }
}

async function applyInventarioV2SchemaGuards(sequelize) {
  await ensureInventarioItemNombreUniqueIndex(sequelize);
  await ensureReservaInventarioUniqueIndex(sequelize);
  await ensureInventarioItemsConstraints(sequelize);
  await ensureReservaInventarioConstraints(sequelize);
  await ensureConsumoInventarioConstraints(sequelize);
  await ensureInventarioMovimientosConstraints(sequelize);
}

module.exports = {
  MOVIMIENTO_TIPOS_CONTROLADOS,
  applyInventarioV2SchemaGuards,
};
