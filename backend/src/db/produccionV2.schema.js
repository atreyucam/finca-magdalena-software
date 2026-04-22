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

async function addCheckConstraint(sequelize, tableName, constraintName, expressionSql) {
  if (await constraintExists(sequelize, tableName, constraintName)) return;
  await sequelize.query(
    `ALTER TABLE "${tableName}" ADD CONSTRAINT "${constraintName}" CHECK (${expressionSql})`
  );
}

async function ensureProduccionDetalleConstraints(sequelize) {
  const tableName = "produccion_detalles";
  if (!(await tableExists(sequelize, tableName))) return;

  await addCheckConstraint(
    sequelize,
    tableName,
    "produccion_detalles_cantidad_positive_chk",
    `"cantidad" > 0`
  );
}

async function ensureProduccionMovimientoConstraints(sequelize) {
  const tableName = "produccion_movimientos";
  if (!(await tableExists(sequelize, tableName))) return;

  await addCheckConstraint(
    sequelize,
    tableName,
    "produccion_movimientos_cantidad_positive_chk",
    `"cantidad" > 0`
  );
}

async function applyProduccionV2SchemaGuards(sequelize) {
  await ensureProduccionDetalleConstraints(sequelize);
  await ensureProduccionMovimientoConstraints(sequelize);
}

module.exports = {
  applyProduccionV2SchemaGuards,
};
