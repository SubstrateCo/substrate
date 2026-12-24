import type { Transaction } from "../../core/executor";
import type { ExtensionColumn } from "../../core/objects/extensions/types";
import { scalarColumn } from "../../core/objects/storage/columns";
import { applyWorkspaceFields } from "../../core/objects/storage/migrations/apply";
import { fieldColumnName, workspaceSchemaName } from "../../core/objects/storage/names";
import { sql } from "drizzle-orm";

/** Match LIKE public.<table> INCLUDING ALL, plus the version and nullable scalar columns. */
export async function checkCopyColumns(
  tx: Transaction,
  organizationId: string,
  key: "project" | "task",
  fields: readonly ExtensionColumn[],
  initialize: boolean,
) {
  const template = `public.${key}s`;
  const target = `${workspaceSchemaName({ organizationId })}.${key}s`;
  const columns = fields.map((field) => {
    const { type } = scalarColumn(field);
    return sql`(${fieldColumnName(field.id)}::text, pg_typeof(NULL::${type})::oid, false, NULL::text)`;
  });
  const differences = await tx.execute<{ name: string; missing: boolean }>(sql`
    WITH inventory AS (
      SELECT a.attrelid, a.attname::text AS name, a.atttypid, a.atttypmod, a.attcollation,
        a.attnotnull, a.attgenerated::text, a.attidentity::text,
        pg_get_expr(d.adbin, d.adrelid) AS expression
      FROM pg_catalog.pg_attribute a LEFT JOIN pg_catalog.pg_attrdef d
        ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE a.attrelid IN (${template}::regclass, ${target}::regclass)
        AND a.attnum > 0 AND NOT a.attisdropped
    ), additions(name, type_id, required, expression) AS (
      VALUES ${sql.join(
        [sql`('extension_version', 'integer'::regtype::oid, true, '0')`, ...columns],
        sql`, `,
      )}
    ), expected AS (
      SELECT name, atttypid, atttypmod, attcollation, attnotnull, attgenerated, attidentity, expression
      FROM inventory WHERE attrelid = ${template}::regclass
      UNION ALL
      SELECT name, type_id, -1, typcollation, required, '', '', expression
      FROM additions JOIN pg_catalog.pg_type ON oid = type_id
    ), actual AS (
      SELECT name, atttypid, atttypmod, attcollation, attnotnull, attgenerated, attidentity, expression
      FROM inventory WHERE attrelid = ${target}::regclass
    )
    SELECT name, actual.name IS NULL AS missing
    FROM expected FULL JOIN actual USING (name)
    WHERE expected IS DISTINCT FROM actual
  `);
  const missing = [];
  for (const difference of differences) {
    const field = fields.find((candidate) => fieldColumnName(candidate.id) === difference.name);
    if (!field || !difference.missing || !initialize)
      throw new Error(`Unexpected workspace ${key} column: ${difference.name}`);
    missing.push(field);
  }
  if (missing.length) await applyWorkspaceFields(tx, organizationId, key, missing);
}
