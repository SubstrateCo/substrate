import type { DatabaseExecutor, Transaction } from "../../core/executor";
import { parseExtensionFields } from "../../core/objects/extensions/definition";
import { objectExtensionFields, objectExtensionValues } from "../../core/objects/extensions/schema";
import type { ExtensionColumn } from "../../core/objects/extensions/types";
import { scalarColumn } from "../../core/objects/storage/columns";
import { workspaceValues } from "../../core/objects/storage/fields";
import { applyWorkspaceFields } from "../../core/objects/storage/migrations/apply";
import { fieldColumnName, workspaceSchemaName } from "../../core/objects/storage/names";
import { provisionWorkspaceTables } from "./provision";
import { and, eq, gt, inArray, sql, type SQL } from "drizzle-orm";

const native = {
  project: sql`entity_id, organization_id, description, image, task_labels,
    task_configuration, task_configuration_revision`,
  task: sql`entity_id, organization_id, project_entity_id, parent_task_entity_id,
    description, status, priority, due_date, label_ids, source_thread_discussion`,
};
type Key = keyof typeof native;

/** Trusted, one-time maintenance only. Stop writers for the entire cutover. */
export function copyWorkspaceTables(db: DatabaseExecutor, organizationId: string) {
  return db.transaction(async (tx) => {
    await provisionWorkspaceTables(tx, organizationId);
    const schema = sql.identifier(workspaceSchemaName({ organizationId }));
    const [state] = await tx.execute<{ source: boolean; destination: boolean }>(sql`
      SELECT EXISTS (SELECT FROM public.projects WHERE organization_id = ${organizationId})
          OR EXISTS (SELECT FROM public.tasks WHERE organization_id = ${organizationId}) AS source,
        EXISTS (SELECT FROM ${schema}.projects) OR EXISTS (SELECT FROM ${schema}.tasks) AS destination
    `);
    if (!state) throw new Error("Cannot determine workspace copy state.");
    if (state.source && state.destination)
      throw new Error("Workspace already contains local rows.");
    const projects = await copyTable(tx, organizationId, "project", state);
    const tasks = await copyTable(tx, organizationId, "task", state);
    if (!state.source) return { projects, tasks };

    // Both copies passed. References cascade on anchor deletion, so clear only the scalar payload.
    await tx
      .update(objectExtensionValues)
      .set({ values: {} })
      .where(
        and(
          eq(objectExtensionValues.organizationId, organizationId),
          inArray(objectExtensionValues.objectKey, ["project", "task"]),
        ),
      );
    await tx.execute(sql`DELETE FROM public.tasks WHERE organization_id = ${organizationId}`);
    await tx.execute(sql`DELETE FROM public.projects WHERE organization_id = ${organizationId}`);
    return { projects, tasks };
  });
}

async function copyTable(
  tx: Transaction,
  organizationId: string,
  key: Key,
  state: { source: boolean; destination: boolean },
) {
  const table = sql.identifier(`${key}s`);
  const target = sql`${sql.identifier(workspaceSchemaName({ organizationId }))}.${table}`;
  // Include all owners, even fields hidden by a layout or a previous project.
  const rows = await tx
    .select({ definition: objectExtensionFields.definition })
    .from(objectExtensionFields)
    .where(
      and(
        eq(objectExtensionFields.organizationId, organizationId),
        eq(objectExtensionFields.objectKey, key),
      ),
    );
  const fields = parseExtensionFields(rows.map((row) => row.definition));
  const decoded = workspaceValues(organizationId, key, fields);
  const scalars = fields.filter((field) => field.type !== "record");
  if (!state.destination && scalars.length) {
    // An empty workspace may already have its catalog columns from a previous run.
    const existing = await tx.execute<{ name: string }>(sql`
      SELECT attname AS name FROM pg_catalog.pg_attribute
      WHERE attrelid = ${`${workspaceSchemaName({ organizationId })}.${key}s`}::regclass
        AND attnum > 0 AND NOT attisdropped
    `);
    const names = new Set(existing.map((column) => column.name));
    const missingFields = scalars.filter((field) => !names.has(fieldColumnName(field.id)));
    await applyWorkspaceFields(tx, organizationId, key, missingFields);
  }
  // The shared headers and anchors survive cutover. No source payload remains on a restart.
  const [missing] = await tx.execute<{ entity_id: string }>(sql`
    SELECT entity_id FROM public.entities
    WHERE organization_id = ${organizationId} AND entity_type = ${key}
    EXCEPT SELECT entity_id FROM ${state.source ? sql`public.${table}` : target}
    WHERE organization_id = ${organizationId} LIMIT 1
  `);
  if (missing) throw new Error(`Missing ${key} row: ${missing.entity_id}`);
  if (!state.source) {
    const [failure] = await tx.execute<{ entity_id: string }>(sql`
      WITH anchors AS (
        SELECT * FROM public.object_extension_values
        WHERE organization_id = ${organizationId} AND object_key = ${key}
      )
      SELECT entity_id FROM ${target} FULL JOIN anchors USING (entity_id)
      WHERE ${table}.organization_id IS DISTINCT FROM ${organizationId}
        OR extension_version IS DISTINCT FROM coalesce(anchors.version, 0)
        OR anchors.values <> '{}'::jsonb
        OR (anchors.entity_id IS NULL AND ${decoded} <> '{}'::jsonb)
      LIMIT 1
    `);
    if (failure) throw new Error(`Invalid migrated ${key}: ${failure.entity_id}`);
    return 0;
  }

  // A single statement satisfies the self-reference even if children precede parents.
  const copied = await tx.execute(sql`
    INSERT INTO ${target} (${native[key]})
    SELECT ${native[key]} FROM public.${table} WHERE organization_id = ${organizationId}
  `);
  await copyCells(tx, organizationId, key, target, scalars);

  const extra = ["extension_version", ...scalars.map((field) => fieldColumnName(field.id))];
  const timestamps = scalars.filter((field) => field.type === "datetime").map((field) => field.id);
  const [failure] = await tx.execute<{ entity_id: string }>(sql`
    WITH original AS (
      SELECT * FROM public.${table} WHERE organization_id = ${organizationId}
    ), anchors AS (
      SELECT * FROM public.object_extension_values
      WHERE organization_id = ${organizationId} AND object_key = ${key}
    ), copied AS (
      SELECT entity_id, to_jsonb(${table}) - ${sql.param(extra)}::text[] AS builtins,
        extension_version, ${decoded} AS cells FROM ${target}
    )
    SELECT entity_id FROM original FULL JOIN copied USING (entity_id)
    FULL JOIN anchors USING (entity_id)
    WHERE original.entity_id IS NULL OR copied.entity_id IS NULL
      OR to_jsonb(original) IS DISTINCT FROM copied.builtins
      OR coalesce(anchors.version, 0) IS DISTINCT FROM copied.extension_version
      OR (coalesce(anchors.values, '{}') - ${sql.param(timestamps)}::text[])
        IS DISTINCT FROM (copied.cells - ${sql.param(timestamps)}::text[])
      OR EXISTS (
        SELECT FROM unnest(${sql.param(timestamps)}::text[]) AS stamp(id)
        WHERE anchors.values -> stamp.id = 'null'::jsonb
          OR anchors.values ->> stamp.id ~ '[.][0-9]{3}[0-9]*[1-9]'
          OR (anchors.values ->> stamp.id)::timestamptz
          IS DISTINCT FROM (copied.cells ->> stamp.id)::timestamptz
      )
    LIMIT 1
  `);
  if (failure) throw new Error(`Workspace ${key} copy mismatch: ${failure.entity_id}`);
  return copied.count;
}

async function copyCells(
  tx: Transaction,
  organizationId: string,
  key: Key,
  target: SQL,
  fields: readonly ExtensionColumn[],
) {
  const columns = fields.map((field) => ({ id: field.id, ...scalarColumn(field) }));
  const source = objectExtensionValues;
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
    const names = [sql`extension_version`, ...columns.map((column) => column.name)];
    const values = batch.map((row) => {
      const cells = columns.map((column) => column.value(row.values[column.id] ?? null));
      return sql`(${sql.join([sql`${row.entityId}::uuid`, sql`${row.version}::integer`, ...cells], sql`, `)})`;
    });
    await tx.execute(sql`
      UPDATE ${target} SET ${sql.join(
        names.map((name) => sql`${name} = src.${name}`),
        sql`, `,
      )}
      FROM (VALUES ${sql.join(values, sql`, `)}) AS src(id, ${sql.join(names, sql`, `)})
      WHERE entity_id = src.id
    `);
    cursor = batch.at(-1)!.entityId;
  }
}
