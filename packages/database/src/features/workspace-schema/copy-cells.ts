import type { Transaction } from "../../core/executor";
import { parseExtensionFields } from "../../core/objects/extensions/definition";
import { objectExtensionFields, objectExtensionValues } from "../../core/objects/extensions/schema";
import type { ExtensionColumn } from "../../core/objects/extensions/types";
import { scalarColumn } from "../../core/objects/storage/columns";
import { workspaceValues } from "../../core/objects/storage/fields";
import type { WorkspaceObject } from "../../core/objects/storage/migrations/plan";
import type { ContactKey } from "./contact-copy-schema";
import { and, eq, gt, sql, type SQL } from "drizzle-orm";

/** Include retired fields and all owners, even fields hidden by a previous project. */
export async function copyFields(tx: Transaction, organizationId: string, key: WorkspaceObject) {
  const rows = await tx
    .select({ definition: objectExtensionFields.definition })
    .from(objectExtensionFields)
    .where(
      and(
        eq(objectExtensionFields.organizationId, organizationId),
        eq(objectExtensionFields.objectKey, key),
      ),
    );
  return parseExtensionFields(rows.map((row) => row.definition)).filter(
    (field) => field.type !== "record",
  );
}

export async function copyCells(
  tx: Transaction,
  organizationId: string,
  key: WorkspaceObject,
  target: SQL,
  fields: readonly ExtensionColumn[],
) {
  const source = objectExtensionValues;
  const columns = fields.map(scalarColumn);
  const names = [sql`extension_version`, ...columns.map((column) => column.name)];
  let cursor: string | undefined;
  for (;;) {
    const batch = await tx
      .select()
      .from(source)
      .where(
        and(
          eq(source.organizationId, organizationId),
          eq(source.objectKey, key),
          cursor ? gt(source.entityId, cursor) : undefined,
        ),
      )
      .orderBy(source.entityId)
      .limit(250);
    if (!batch.length) return;
    const values = batch.map((row) => {
      const cells = columns.map(({ field, value }) => value(row.values[field.id] ?? null));
      return sql`(${sql.join([sql`${row.entityId}::uuid`, sql`${row.version}::integer`, ...cells], sql`, `)})`;
    });
    await tx.execute(sql`
      UPDATE ${target} SET ${sql.join(
        names.map((name) => sql`${name} = src.${name}`),
        sql`, `,
      )}
      FROM (VALUES ${sql.join(values, sql`, `)}) AS src(id, ${sql.join(names, sql`, `)})
      WHERE organization_id = ${organizationId} AND entity_id = src.id
    `);
    cursor = batch.at(-1)!.entityId;
  }
}

export async function verifyContactCells(
  tx: Transaction,
  organizationId: string,
  key: ContactKey,
  target: SQL,
  fields: readonly ExtensionColumn[],
  copying: boolean,
) {
  const timestampIds = fields.flatMap((field) => (field.type === "datetime" ? [field.id] : []));
  const timestamps = sql`${sql.param(timestampIds)}::text[]`;
  // After cutover, scalar edits advance the local version only. A reference anchor may be older.
  const invalid = copying
    ? sql`
    d.extension_version IS DISTINCT FROM coalesce(a.version, 0)
    OR (coalesce(a.values, '{}') - ${timestamps}) IS DISTINCT FROM (d.cells - ${timestamps})
    OR EXISTS (
      SELECT FROM unnest(${timestamps}) stamp(id)
      WHERE a.values -> stamp.id = 'null'::jsonb
        OR a.values ->> stamp.id ~ '[.][0-9]{3}[0-9]*[1-9]'
        OR (a.values ->> stamp.id)::timestamptz IS DISTINCT FROM (d.cells ->> stamp.id)::timestamptz
    )
  `
    : sql`a.values <> '{}'::jsonb OR d.extension_version < coalesce(a.version, 0)
    OR (d.extension_version = 0 AND a.entity_id IS NULL AND d.cells <> '{}'::jsonb)`;
  const [mismatch] = await tx.execute<{ entity_id: string }>(sql`
    WITH headers AS (
      SELECT entity_id FROM public.entities WHERE organization_id = ${organizationId} AND entity_type = ${key}
    ), anchors AS (
      SELECT entity_id, version, values FROM public.object_extension_values
      WHERE organization_id = ${organizationId} AND object_key = ${key}
    ), copied AS (
      SELECT entity_id, extension_version, ${workspaceValues(organizationId, key, fields)} AS cells
      FROM ${target}
    )
    SELECT entity_id FROM headers h FULL JOIN copied d USING (entity_id)
    FULL JOIN anchors a USING (entity_id)
    WHERE h.entity_id IS NULL OR d.entity_id IS NULL OR (${invalid})
    LIMIT 1
  `);
  if (mismatch) throw new Error(`Invalid ${key} copy: ${mismatch.entity_id}`);
}
