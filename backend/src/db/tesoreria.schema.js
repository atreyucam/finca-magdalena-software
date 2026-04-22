async function tableExists(sequelize, tableName) {
  const [rows] = await sequelize.query(
    `
      SELECT 1
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name = :tableName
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

async function indexExists(sequelize, indexName) {
  const [rows] = await sequelize.query(
    `
      SELECT 1
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND indexname = :indexName
      LIMIT 1
    `,
    { replacements: { indexName } }
  );

  return rows.length > 0;
}

async function addCheckConstraint(sequelize, tableName, constraintName, expressionSql) {
  if (!(await tableExists(sequelize, tableName))) return;
  if (await constraintExists(sequelize, tableName, constraintName)) return;

  await sequelize.query(
    `ALTER TABLE "${tableName}" ADD CONSTRAINT "${constraintName}" CHECK (${expressionSql})`
  );
}

async function ensureUniqueIndexes(sequelize) {
  if (await tableExists(sequelize, "cuentas_tesoreria")) {
    if (!(await indexExists(sequelize, "cuentas_tesoreria_nombre_lower_uk"))) {
      await sequelize.query(`
        CREATE UNIQUE INDEX "cuentas_tesoreria_nombre_lower_uk"
        ON "cuentas_tesoreria" (LOWER("nombre"))
      `);
    }
  }

  if (await tableExists(sequelize, "turnos_caja")) {
    if (!(await indexExists(sequelize, "turnos_caja_cuenta_abierta_uk"))) {
      await sequelize.query(`
        CREATE UNIQUE INDEX "turnos_caja_cuenta_abierta_uk"
        ON "turnos_caja" ("cuenta_id")
        WHERE "estado" = 'ABIERTO'
      `);
    }
  }
}

async function ensureTesoreriaConstraints(sequelize) {
  await addCheckConstraint(
    sequelize,
    "cuentas_tesoreria",
    "cuentas_tesoreria_saldo_non_negative_chk",
    `"saldo_actual" >= 0`
  );
  await addCheckConstraint(
    sequelize,
    "movimientos_tesoreria",
    "movimientos_tesoreria_monto_positive_chk",
    `"monto" > 0`
  );
  await addCheckConstraint(
    sequelize,
    "pagos_compra",
    "pagos_compra_monto_positive_chk",
    `"monto" > 0`
  );
  await addCheckConstraint(
    sequelize,
    "pagos_nomina",
    "pagos_nomina_monto_positive_chk",
    `"monto" > 0`
  );
  await addCheckConstraint(
    sequelize,
    "cobros_venta",
    "cobros_venta_monto_positive_chk",
    `"monto" > 0`
  );
  await addCheckConstraint(
    sequelize,
    "turnos_caja",
    "turnos_caja_saldos_non_negative_chk",
    `"saldo_inicial" >= 0
      AND ("saldo_final_esperado" IS NULL OR "saldo_final_esperado" >= 0)
      AND ("saldo_final_real" IS NULL OR "saldo_final_real" >= 0)`
  );
}

async function applyTesoreriaSchemaGuards(sequelize) {
  await ensureTesoreriaConstraints(sequelize);
  await ensureUniqueIndexes(sequelize);
}

module.exports = {
  applyTesoreriaSchemaGuards,
};
