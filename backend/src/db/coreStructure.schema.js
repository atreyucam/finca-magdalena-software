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

async function columnExists(sequelize, tableName, columnName) {
  const [rows] = await sequelize.query(
    `
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = :tableName
        AND column_name = :columnName
      LIMIT 1
    `,
    { replacements: { tableName, columnName } }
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

async function dropConstraintIfExists(sequelize, tableName, constraintName) {
  if (!(await tableExists(sequelize, tableName))) return;
  if (!(await constraintExists(sequelize, tableName, constraintName))) return;
  await sequelize.query(`ALTER TABLE "${tableName}" DROP CONSTRAINT "${constraintName}"`);
}

async function dropIndexIfExists(sequelize, indexName) {
  if (!(await indexExists(sequelize, indexName))) return;
  await sequelize.query(`DROP INDEX "${indexName}"`);
}

async function ensureIndex(sequelize, tableName, indexName, definitionSql) {
  if (!(await tableExists(sequelize, tableName))) return;
  if (await indexExists(sequelize, indexName)) return;
  await sequelize.query(`CREATE ${definitionSql}`);
}

async function dropLegacyUniqueOnLoteNombre(sequelize) {
  if (!(await tableExists(sequelize, "lotes"))) return;

  await dropConstraintIfExists(sequelize, "lotes", "lotes_nombre_key");
  await dropConstraintIfExists(sequelize, "lotes", "lotes_nombre_unique");
  await dropIndexIfExists(sequelize, "lotes_nombre_key");
  await dropIndexIfExists(sequelize, "lotes_nombre_unique");

  const [constraintRows] = await sequelize.query(
    `
      SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public'
        AND t.relname = 'lotes'
        AND c.contype = 'u'
        AND pg_get_constraintdef(c.oid) = 'UNIQUE (nombre)'
    `
  );

  for (const row of constraintRows) {
    await dropConstraintIfExists(sequelize, "lotes", row.conname);
  }

  const [indexRows] = await sequelize.query(
    `
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename = 'lotes'
        AND indexdef ILIKE 'CREATE UNIQUE INDEX % ON public.lotes USING btree (nombre)%'
    `
  );

  for (const row of indexRows) {
    await dropIndexIfExists(sequelize, row.indexname);
  }
}

async function ensureLotesUniquePerFinca(sequelize) {
  await dropLegacyUniqueOnLoteNombre(sequelize);
  await ensureIndex(
    sequelize,
    "lotes",
    "lotes_finca_nombre_uk",
    `UNIQUE INDEX "lotes_finca_nombre_uk" ON "lotes" ("finca_id", "nombre")`
  );
}

async function ensureUsuarioFincaIndexes(sequelize) {
  await ensureIndex(
    sequelize,
    "usuarios_fincas",
    "usuarios_fincas_usuario_finca_uk",
    `UNIQUE INDEX "usuarios_fincas_usuario_finca_uk" ON "usuarios_fincas" ("usuario_id", "finca_id")`
  );
}

async function ensureFincaIndexes(sequelize) {
  if ((await tableExists(sequelize, "compras")) && (await columnExists(sequelize, "compras", "finca_id"))) {
    await ensureIndex(
      sequelize,
      "compras",
      "compras_finca_id_idx",
      `INDEX "compras_finca_id_idx" ON "compras" ("finca_id")`
    );
  }

  if ((await tableExists(sequelize, "ventas")) && (await columnExists(sequelize, "ventas", "finca_id"))) {
    await ensureIndex(
      sequelize,
      "ventas",
      "ventas_finca_id_idx",
      `INDEX "ventas_finca_id_idx" ON "ventas" ("finca_id")`
    );
  }
}

async function applyCoreStructureSchemaGuards(sequelize) {
  await ensureLotesUniquePerFinca(sequelize);
  await ensureUsuarioFincaIndexes(sequelize);
  await ensureFincaIndexes(sequelize);
}

module.exports = {
  applyCoreStructureSchemaGuards,
};
