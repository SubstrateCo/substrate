import type { TaskRecordType } from "@substrate/contracts/tasks/records";

import type { Transaction } from "../../core/executor";
import type { ExtensionColumn } from "../../core/objects/extensions/types";
import { scalarColumn } from "../../core/objects/storage/columns";
import { applyWorkspaceFields } from "../../core/objects/storage/migrations/apply";
import { fieldColumnName, workspaceSchemaName } from "../../core/objects/storage/names";
import { sql } from "drizzle-orm";

/** Pass null for tables without extension support. An empty catalog still needs a version. */
export function copyColumnInventory(
  organizationId: string,
  table: string,
  fields: readonly ExtensionColumn[] | null,
) {
  const template = `public.${table}`;
  const target = `${workspaceSchemaName({ organizationId })}.${table}`;
  const additions = (fields ?? []).map((field) => {
    const { name, type } = scalarColumn(field);
    return sql`(${name.value}::text, pg_typeof(NULL::${type})::oid, false, NULL::text)`;
  });
  if (fields) additions.push(sql`('extension_version', 'integer'::regtype::oid, true, '0')`);
  return sql`
    WITH inventory AS (
      SELECT a.attrelid, a.attname::text AS name, a.atttypid, a.atttypmod, a.attcollation,
        a.attnotnull, a.attgenerated::text, a.attidentity::text,
        pg_get_expr(d.adbin, d.adrelid) AS expression
      FROM pg_catalog.pg_attribute a LEFT JOIN pg_catalog.pg_attrdef d
        ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE a.attrelid IN (${template}::regclass, ${target}::regclass)
        AND a.attnum > 0 AND NOT a.attisdropped
    ), expected AS (
      SELECT name, atttypid, atttypmod, attcollation, attnotnull, attgenerated, attidentity, expression
      FROM inventory WHERE attrelid = ${template}::regclass
      ${
        additions.length
          ? sql`UNION ALL
        SELECT name, type_id, -1, typcollation, required, '', '', expression
        FROM (VALUES ${sql.join(additions, sql`, `)}) extras(name, type_id, required, expression)
        JOIN pg_catalog.pg_type ON oid = type_id`
          : sql``
      }
    ), actual AS (
      SELECT name, atttypid, atttypmod, attcollation, attnotnull, attgenerated, attidentity, expression
      FROM inventory WHERE attrelid = ${target}::regclass
    ), comparison AS (
      SELECT name, name IN (SELECT name FROM inventory WHERE attrelid = ${template}::regclass) AS native,
        expected.expression, actual.name IS NULL AS missing,
        expected IS NOT DISTINCT FROM actual AS valid
      FROM expected FULL JOIN actual USING (name)
    )
  `;
}

export async function checkCopyColumns(
  tx: Transaction,
  organizationId: string,
  key: TaskRecordType,
  fields: readonly ExtensionColumn[],
  initialize: boolean,
) {
  const differences = await tx.execute<{ name: string; missing: boolean }>(sql`
    ${copyColumnInventory(organizationId, `${key}s`, fields)}
    SELECT name, missing FROM comparison WHERE NOT valid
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
