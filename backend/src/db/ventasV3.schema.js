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

async function addColumnIfMissing(sequelize, tableName, columnName, definitionSql) {
  if (!(await tableExists(sequelize, tableName))) return;
  if (await columnExists(sequelize, tableName, columnName)) return;

  await sequelize.query(
    `ALTER TABLE "${tableName}" ADD COLUMN "${columnName}" ${definitionSql}`
  );
}

async function addCheckConstraint(sequelize, tableName, constraintName, expressionSql) {
  if (!(await tableExists(sequelize, tableName))) return;
  if (await constraintExists(sequelize, tableName, constraintName)) return;

  await sequelize.query(
    `ALTER TABLE "${tableName}" ADD CONSTRAINT "${constraintName}" CHECK (${expressionSql})`
  );
}

async function addForeignKeyConstraint(
  sequelize,
  tableName,
  constraintName,
  columnName,
  referenceTable,
  referenceColumn
) {
  if (!(await tableExists(sequelize, tableName))) return;
  if (await constraintExists(sequelize, tableName, constraintName)) return;

  await sequelize.query(`
    ALTER TABLE "${tableName}"
    ADD CONSTRAINT "${constraintName}"
    FOREIGN KEY ("${columnName}") REFERENCES "${referenceTable}"("${referenceColumn}")
    ON UPDATE CASCADE
    ON DELETE RESTRICT
  `);
}

async function ensureVentasTableColumns(sequelize) {
  if (!(await tableExists(sequelize, "ventas"))) return;

  await sequelize.query(`
    ALTER TABLE "ventas"
    ALTER COLUMN "estado" TYPE VARCHAR(40) USING "estado"::text
  `);

  await sequelize.query(`
    UPDATE "ventas"
    SET "estado" = CASE
      WHEN "estado" = 'PENDIENTE' THEN 'ENTREGADA'
      WHEN "estado" = 'LIQUIDADA' THEN 'LIQUIDADA'
      WHEN "estado" = 'PAGADA' THEN 'FACTURADA'
      WHEN "estado" = 'CANCELADA' THEN 'ANULADA'
      ELSE "estado"
    END
    WHERE "estado" IN ('PENDIENTE', 'LIQUIDADA', 'PAGADA', 'CANCELADA')
  `);

  await sequelize.query(`
    ALTER TABLE "ventas"
    ALTER COLUMN "estado" SET DEFAULT 'BORRADOR'
  `);

  await sequelize.query(`
    ALTER TABLE "ventas"
    ALTER COLUMN "fecha_entrega" DROP NOT NULL
  `);

  if (!(await columnExists(sequelize, "ventas", "fecha_facturacion"))) {
    await sequelize.query(`
      ALTER TABLE "ventas"
      ADD COLUMN "fecha_facturacion" DATE
    `);
  }

  await sequelize.query(`
    ALTER TABLE "ventas"
    ALTER COLUMN "gavetas_entregadas" SET DEFAULT 0.00,
    ALTER COLUMN "gavetas_devueltas" SET DEFAULT 0.00,
    ALTER COLUMN "gavetas_merma" SET DEFAULT 0.00,
    ALTER COLUMN "subtotal" SET DEFAULT 0.00,
    ALTER COLUMN "total" SET DEFAULT 0.00
  `);

  await sequelize.query(`
    UPDATE "ventas"
    SET
      "gavetas_entregadas" = COALESCE("gavetas_entregadas", 0.00),
      "gavetas_devueltas" = COALESCE("gavetas_devueltas", 0.00),
      "gavetas_merma" = COALESCE("gavetas_merma", 0.00),
      "subtotal" = COALESCE("subtotal", 0.00),
      "total" = COALESCE("total", 0.00)
  `);
}

async function ensureVentasV3Constraints(sequelize) {
  await addColumnIfMissing(sequelize, "liquidaciones_cliente", "consistencia_alerta", "BOOLEAN NOT NULL DEFAULT FALSE");
  await addColumnIfMissing(sequelize, "liquidaciones_cliente", "consistencia_alerta_mensaje", "TEXT");
  await addColumnIfMissing(sequelize, "liquidaciones_cliente", "consistencia_alerta_payload", "JSONB");

  await addColumnIfMissing(sequelize, "facturas_venta", "total_snapshot", "DECIMAL(14, 2) NOT NULL DEFAULT 0.00");
  await addColumnIfMissing(
    sequelize,
    "facturas_venta",
    "detalle_snapshot_json",
    "JSONB NOT NULL DEFAULT '[]'::jsonb"
  );

  await addColumnIfMissing(sequelize, "devolucion_detalles", "entrega_detalle_id", "BIGINT");

  if (
    (await tableExists(sequelize, "devolucion_detalles")) &&
    (await columnExists(sequelize, "devolucion_detalles", "entrega_detalle_id"))
  ) {
    await sequelize.query(`
      UPDATE "devolucion_detalles" dd
      SET "entrega_detalle_id" = src.entrega_detalle_id
      FROM (
        SELECT
          dd2.id AS devolucion_detalle_id,
          ed.id AS entrega_detalle_id
        FROM "devolucion_detalles" dd2
        JOIN "devoluciones_venta" dv ON dv.id = dd2.devolucion_id
        JOIN "entregas_venta" ev ON ev.venta_id = dv.venta_id
        JOIN "entrega_detalles" ed
          ON ed.entrega_id = ev.id
         AND ed.produccion_detalle_origen_id = dd2.produccion_detalle_origen_id
      ) src
      WHERE dd.id = src.devolucion_detalle_id
        AND dd.entrega_detalle_id IS NULL
    `);

    await sequelize.query(`
      ALTER TABLE "devolucion_detalles"
      ALTER COLUMN "entrega_detalle_id" SET NOT NULL
    `);

    await sequelize.query(`
      CREATE INDEX IF NOT EXISTS "devolucion_detalles_entrega_detalle_id_idx"
      ON "devolucion_detalles" ("entrega_detalle_id")
    `);

    await addForeignKeyConstraint(
      sequelize,
      "devolucion_detalles",
      "devolucion_detalles_entrega_detalle_id_fk",
      "entrega_detalle_id",
      "entrega_detalles",
      "id"
    );
  }

  if (await tableExists(sequelize, "facturas_venta")) {
    await sequelize.query(`
      UPDATE "facturas_venta"
      SET
        "total_snapshot" = COALESCE("total_snapshot", "total", 0.00),
        "detalle_snapshot_json" = COALESCE("detalle_snapshot_json", '[]'::jsonb)
    `);
  }

  await addCheckConstraint(
    sequelize,
    "entrega_detalles",
    "entrega_detalles_cantidad_positive_chk",
    `"cantidad_gavetas" > 0`
  );
  await addCheckConstraint(
    sequelize,
    "liquidacion_detalles",
    "liquidacion_detalles_kilos_positive_chk",
    `"kilos" > 0`
  );
  await addCheckConstraint(
    sequelize,
    "liquidacion_detalles",
    "liquidacion_detalles_precio_non_negative_chk",
    `"precio_unitario" >= 0`
  );
  await addCheckConstraint(
    sequelize,
    "liquidacion_detalles",
    "liquidacion_detalles_total_non_negative_chk",
    `"total" >= 0`
  );
  await addCheckConstraint(
    sequelize,
    "devolucion_detalles",
    "devolucion_detalles_cantidad_positive_chk",
    `"cantidad_gavetas" > 0`
  );
  await addCheckConstraint(
    sequelize,
    "facturas_venta",
    "facturas_venta_total_non_negative_chk",
    `"total" >= 0`
  );
  await addCheckConstraint(
    sequelize,
    "facturas_venta",
    "facturas_venta_total_snapshot_non_negative_chk",
    `"total_snapshot" >= 0`
  );
}

async function applyVentasV3SchemaGuards(sequelize) {
  await ensureVentasTableColumns(sequelize);
  await ensureVentasV3Constraints(sequelize);
}

module.exports = {
  applyVentasV3SchemaGuards,
};
