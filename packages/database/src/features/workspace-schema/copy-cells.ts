import { isScalarField } from "@substrate/contracts/objects/fields";

import type { Transaction } from "../../core/executor";
import { parseExtensionFields } from "../../core/objects/extensions/definition";
import { objectExtensionFields, objectExtensionValues } from "../../core/objects/extensions/schema";
import type { ExtensionColumn } from "../../core/objects/extensions/types";
import { scalarColumn } from "../../core/objects/storage/columns";
import {
  workspaceObjectTable,
  type WorkspaceObject,
} from "../../core/objects/storage/migrations/plan";
import { and, eq, gt, sql, type SQL } from "drizzle-orm";

// Nested transactions inherit the caller's snapshot, regardless of the requested isolation.
export async function requireCopySnapshot(tx: Transaction, kind: "Workspace" | "Contact") {
  const [snapshot] = await tx.execute(sql`SHOW transaction_isolation`);
  const isolation = snapshot?.transaction_isolation;
  if (isolation !== "repeatable read" && isolation !== "serializable")
    throw new Error(`${kind} copy requires a repeatable read or serializable transaction.`);
}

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
  return parseExtensionFields(rows.map((row) => row.definition)).filter(isScalarField);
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

/** Clear only verified versions. Keep the shared row as the parent of ordered references. */
export function clearCopiedCells(tx: Transaction, organizationId: string, key: WorkspaceObject) {
  return tx.execute(sql`
    UPDATE public.object_extension_values a SET values = '{}'::jsonb
    FROM ${workspaceObjectTable(organizationId, key)} dest
    WHERE a.organization_id = ${organizationId} AND a.object_key = ${key}
      AND a.organization_id = dest.organization_id AND a.entity_id = dest.entity_id
      AND a.version = dest.extension_version AND a.values <> '{}'::jsonb
  `);
}

/** Compare timestamps as instants, rejecting any precision lost by the millisecond projection. */
export function copiedCellsDiffer(fields: readonly ExtensionColumn[]) {
  const timestampIds = fields.flatMap((field) => (field.type === "datetime" ? [field.id] : []));
  const timestamps = sql`${sql.param(timestampIds)}::text[]`;
  return sql`
    copied.extension_version IS DISTINCT FROM coalesce(anchors.version, 0)
    OR (coalesce(anchors.values, '{}') - ${timestamps}) IS DISTINCT FROM (copied.cells - ${timestamps})
    OR EXISTS (
      SELECT FROM unnest(${timestamps}) stamp(id)
      WHERE anchors.values -> stamp.id = 'null'::jsonb
        OR anchors.values ->> stamp.id ~ '[.][0-9]{3}[0-9]*[1-9]'
        OR (anchors.values ->> stamp.id)::timestamptz
          IS DISTINCT FROM (copied.cells ->> stamp.id)::timestamptz
    )
  `;
}

export async function findCellMismatch(
  tx: Transaction,
  organizationId: string,
  key: WorkspaceObject,
  decoded: SQL,
  copiedFields?: readonly ExtensionColumn[],
) {
  // After cutover, scalar edits advance the local version only. A reference anchor may be older.
  const invalid = copiedFields
    ? copiedCellsDiffer(copiedFields)
    : sql`anchors.values <> '{}'::jsonb OR copied.extension_version < coalesce(anchors.version, 0)
    OR (copied.extension_version = 0 AND anchors.entity_id IS NULL AND copied.cells <> '{}'::jsonb)`;
  const [mismatch] = await tx.execute<{ entity_id: string }>(sql`
    WITH headers AS (
      SELECT entity_id FROM public.entities WHERE organization_id = ${organizationId} AND entity_type = ${key}
    ), anchors AS (
      SELECT entity_id, version, values FROM public.object_extension_values
      WHERE organization_id = ${organizationId} AND object_key = ${key}
    ), copied AS (
      SELECT entity_id, organization_id, extension_version, ${decoded} AS cells
      FROM ${workspaceObjectTable(organizationId, key)}
    )
    SELECT entity_id FROM headers FULL JOIN copied USING (entity_id)
    FULL JOIN anchors USING (entity_id)
    WHERE headers.entity_id IS NULL OR copied.organization_id IS DISTINCT FROM ${organizationId}
      OR (${invalid})
    LIMIT 1
  `);
  return mismatch;
}
