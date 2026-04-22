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

async function ensureComprasConstraints(sequelize) {
  const tableName = "compras";
  if (!(await tableExists(sequelize, tableName))) return;

  await addCheckConstraint(
    sequelize,
    tableName,
    "compras_totales_non_negative_chk",
    `"subtotal" >= 0 AND "total" >= 0 AND "saldo_pendiente" >= 0`
  );
  await addCheckConstraint(
    sequelize,
    tableName,
    "compras_subtotal_matches_total_chk",
    `"subtotal" = "total"`
  );
  await addCheckConstraint(
    sequelize,
    tableName,
    "compras_credito_consistency_chk",
    `
      (
        "estado" = 'ANULADA'
        AND "saldo_pendiente" = 0
      )
      OR (
        "estado" = 'ACTIVA'
        AND "forma_pago" = 'CREDITO'
        AND "saldo_pendiente" >= 0
        AND "saldo_pendiente" <= "total"
      )
      OR (
        "estado" = 'ACTIVA'
        AND "forma_pago" IN ('EFECTIVO', 'TRANSFERENCIA')
        AND "saldo_pendiente" = 0
      )
    `
  );
}

async function ensureCompraDetallesConstraints(sequelize) {
  const tableName = "compra_detalles";
  if (!(await tableExists(sequelize, tableName))) return;

  await addCheckConstraint(
    sequelize,
    tableName,
    "compra_detalles_non_negative_chk",
    `"cantidad" > 0 AND "costo_unitario" >= 0 AND "subtotal" >= 0`
  );
  await addCheckConstraint(
    sequelize,
    tableName,
    "compra_detalles_subtotal_matches_chk",
    `"subtotal" = ROUND(("cantidad" * "costo_unitario")::numeric, 2)`
  );
}

async function ensureComprasLegacyIndexes(sequelize) {
  const tableName = "compras";
  if (!(await tableExists(sequelize, tableName))) return;

  if (!(await indexExists(sequelize, tableName, "compras_numero_factura_unique_not_null"))) {
    await sequelize.query(`
      CREATE UNIQUE INDEX "compras_numero_factura_unique_not_null"
      ON "${tableName}" ("numero_factura")
      WHERE "numero_factura" IS NOT NULL
    `);
  }
}

async function applyComprasV2SchemaGuards(sequelize) {
  await ensureComprasConstraints(sequelize);
  await ensureCompraDetallesConstraints(sequelize);
  await ensureComprasLegacyIndexes(sequelize);
}

module.exports = {
  applyComprasV2SchemaGuards,
};
