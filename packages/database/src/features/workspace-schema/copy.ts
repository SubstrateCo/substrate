import type { DatabaseExecutor, Transaction } from "../../core/executor";
import { parseExtensionFields } from "../../core/objects/extensions/definition";
import { objectExtensionFields, objectExtensionValues } from "../../core/objects/extensions/schema";
import type { ExtensionColumn } from "../../core/objects/extensions/types";
import { scalarColumn } from "../../core/objects/storage/columns";
import { workspaceValues } from "../../core/objects/storage/fields";
import { fieldColumnName, workspaceSchemaName } from "../../core/objects/storage/names";
import { checkCopyColumns } from "./copy-columns";
import { provisionWorkspaceTables } from "./provision";
import { and, eq, gt, sql, type SQL } from "drizzle-orm";

const native = {
  project: sql`entity_id, organization_id, description, image, task_labels,
    task_configuration, task_configuration_revision`,
  task: sql`entity_id, organization_id, project_entity_id, parent_task_entity_id,
    description, status, priority, due_date, label_ids, source_thread_discussion`,
};
type Key = keyof typeof native;

/** Trusted, one-time maintenance only. Stop writers for the entire cutover. */
export function copyWorkspaceTables(db: DatabaseExecutor, organizationId: string) {
  return db.transaction(
    async (tx) => {
      // Nested transactions use the caller's snapshot, regardless of the options below.
      const [snapshot] = await tx.execute(sql`SHOW transaction_isolation`);
      if (
        snapshot?.transaction_isolation !== "repeatable read" &&
        snapshot?.transaction_isolation !== "serializable"
      )
        throw new Error("Workspace copy requires a repeatable read or serializable transaction.");
      // A bound workspace with no public rows is verification-only, even after its last deletion.
      const [prior] = await tx.execute<{ bound: boolean }>(sql`
        SELECT EXISTS (SELECT FROM public.workspace_schemas WHERE organization_id = ${organizationId}) AS bound
      `);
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
      if (state.source) await checkCopyDependencies(tx, organizationId);
      const initial = state.source || prior?.bound === false;
      const projects = await copyTable(tx, organizationId, "project", state.source, initial);
      const tasks = await copyTable(tx, organizationId, "task", state.source, initial);
      if (!state.source) return { projects, tasks };

      // Both copies passed in this snapshot. Keep the anchors that own reference rows.
      for (const key of ["task", "project"] as const) {
        const table = sql.identifier(`${key}s`);
        await tx.execute(sql`
        UPDATE public.object_extension_values a SET values = '{}'::jsonb
        FROM ${schema}.${table} local
        WHERE a.organization_id = ${organizationId} AND a.object_key = ${key}
          AND a.organization_id = local.organization_id AND a.entity_id = local.entity_id
          AND a.version = local.extension_version AND a.values <> '{}'::jsonb
      `);
        const deleted = await tx.execute(sql`
        DELETE FROM public.${table} original USING ${schema}.${table} local
        WHERE original.organization_id = ${organizationId}
          AND original.organization_id = local.organization_id AND original.entity_id = local.entity_id
      `);
        if (deleted.count !== (key === "task" ? tasks : projects))
          throw new Error(`Workspace ${key} cleanup count mismatch.`);
      }
      return { projects, tasks };
    },
    { isolationLevel: "repeatable read" },
  );
}

// Message references and provenance belong to shared entities. Older schemas cascaded
// task deletion to conversations; refuse to copy if any indirect writes are possible.
async function checkCopyDependencies(tx: Transaction, organizationId: string) {
  const schema = workspaceSchemaName({ organizationId });
  const [dependency] = await tx.execute<{ name: string }>(sql`
    SELECT conname AS name FROM pg_catalog.pg_constraint
    WHERE contype = 'f' AND confdeltype IN ('c', 'n', 'd')
      AND confrelid IN ('public.projects'::regclass, 'public.tasks'::regclass)
    UNION ALL
    SELECT tgname FROM pg_catalog.pg_trigger
    WHERE NOT tgisinternal AND tgenabled <> 'D' AND tgrelid IN (
      'public.projects'::regclass, 'public.tasks'::regclass, 'public.object_extension_values'::regclass,
      ${`${schema}.projects`}::regclass, ${`${schema}.tasks`}::regclass
    )
    LIMIT 1
  `);
  if (dependency) throw new Error(`Unsafe workspace copy dependency: ${dependency.name}`);
}

async function copyTable(
  tx: Transaction,
  organizationId: string,
  key: Key,
  copying: boolean,
  initial: boolean,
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
  await checkCopyColumns(tx, organizationId, key, scalars, initial);
  if (!copying) {
    // Local edits advance extension_version without changing the shared reference anchor.
    const [failure] = await tx.execute<{ entity_id: string }>(sql`
      WITH headers AS (
        SELECT entity_id FROM public.entities WHERE organization_id = ${organizationId} AND entity_type = ${key}
      ), anchors AS (
        SELECT * FROM public.object_extension_values
        WHERE organization_id = ${organizationId} AND object_key = ${key}
      )
      SELECT entity_id FROM ${target} FULL JOIN headers USING (entity_id)
      FULL JOIN anchors USING (entity_id)
      WHERE headers.entity_id IS NULL OR ${table}.organization_id IS DISTINCT FROM ${organizationId}
        OR extension_version < coalesce(anchors.version, 0)
        OR anchors.values <> '{}'::jsonb
        OR (extension_version = 0 AND anchors.entity_id IS NULL AND ${decoded} <> '{}'::jsonb)
      LIMIT 1
    `);
    if (failure) throw new Error(`Invalid migrated ${key}: ${failure.entity_id}`);
    return 0;
  }

  const [missing] = await tx.execute<{ entity_id: string }>(sql`
    SELECT entity_id FROM public.entities
    WHERE organization_id = ${organizationId} AND entity_type = ${key}
    EXCEPT SELECT entity_id FROM public.${table} WHERE organization_id = ${organizationId} LIMIT 1
  `);
  if (missing) throw new Error(`Missing ${key} row: ${missing.entity_id}`);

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
