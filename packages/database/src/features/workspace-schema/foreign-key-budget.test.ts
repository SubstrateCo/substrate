import { workspaceSchemaName } from "../../core/objects/storage/names";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { expect, test } from "bun:test";
import { sql, type SQL } from "drizzle-orm";

const f = setupDatabase();
const own = workspaceSchemaName({ organizationId: f.orgA });
type WorkspaceLocks = { relations: number; unrelated: number; namespaces: number };

// Count each relation once even if the backend holds several lock modes on it.
// Only the measured write and the catalog query run in this transaction.
async function measure(write: SQL) {
  const rollback = new Error("Discard measured write");
  let result: WorkspaceLocks | undefined;
  const error = await rejection(
    f.db.transaction(async (tx) => {
      expect(await tx.execute(write)).toHaveLength(1);
      [result] = await tx.execute<WorkspaceLocks>(sql`
        SELECT count(DISTINCT l.relation)::int AS relations,
          count(DISTINCT l.relation) FILTER (WHERE n.nspname <> ${own})::int AS unrelated,
          count(DISTINCT n.oid)::int AS namespaces
        FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE l.pid = pg_backend_pid() AND l.locktype = 'relation' AND l.granted
          AND l.database = (SELECT oid FROM pg_database WHERE datname = current_database())
          AND n.nspname ~ '^ws_[0-9a-f]{60}$'
      `);
      throw rollback;
    }),
  );
  if (error !== rollback) throw error;
  if (!result) throw new Error("Missing lock measurement");
  return result;
}

async function sample(size: number, task: string, destination: string) {
  const [catalog] = await f.db.execute<{
    workspaces: number;
    actions: number;
    local_actions: number;
  }>(sql`
    SELECT (SELECT count(*)::int FROM public.workspace_schemas) AS workspaces,
      count(*)::int AS actions,
      count(*) FILTER (WHERE n.nspname ~ '^ws_[0-9a-f]{60}$')::int AS local_actions
    FROM pg_trigger t JOIN pg_constraint k ON t.tgconstraint = k.oid
    JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE t.tgrelid = 'public.entities'::regclass AND k.confrelid = t.tgrelid
      AND k.contype = 'f' AND t.tgisinternal AND t.tgenabled <> 'D'
      -- Exclude the referencing-side checks on the self-referential access key.
      AND t.tgfoid NOT IN ('pg_catalog."RI_FKey_check_ins"()'::regprocedure,
                           'pg_catalog."RI_FKey_check_upd"()'::regprocedure)
  `);
  expect(catalog?.workspaces).toBe(size);
  const deletion = await measure(sql`DELETE FROM public.entities
    WHERE entity_id = ${f.bob} AND entity_type = 'actor' RETURNING entity_id`);
  const move = await measure(sql`
    WITH moved AS (
      UPDATE public.entities SET access_entity_id = ${destination}
      WHERE entity_id = ${task} RETURNING entity_id, access_entity_id
    )
    UPDATE ${sql.identifier(own)}.tasks t SET project_entity_id = moved.access_entity_id
    FROM moved WHERE t.entity_id = moved.entity_id AND t.project_entity_id <> moved.access_entity_id
    RETURNING t.entity_id`);
  const title = await measure(sql`UPDATE public.entities SET title = 'Changed'
    WHERE entity_id = ${task} RETURNING entity_id`);
  return { ...catalog, deletion, move, title };
}

test("actor deletion and task moves lock no unrelated workspace relations as organizations grow", async () => {
  const project = crypto.randomUUID();
  const destination = crypto.randomUUID();
  const task = crypto.randomUUID();
  const schema = sql.identifier(own);
  await f.db
    .execute(sql`INSERT INTO public.entities (organization_id, entity_id, entity_type, access_entity_id)
    VALUES (${f.orgA}, ${project}, 'project', ${project}), (${f.orgA}, ${destination}, 'project', ${destination}),
      (${f.orgA}, ${task}, 'task', ${project})`);
  await f.db.execute(sql`INSERT INTO ${schema}.projects (organization_id, entity_id)
    VALUES (${f.orgA}, ${project}), (${f.orgA}, ${destination})`);
  await f.db.execute(sql`INSERT INTO ${schema}.tasks (organization_id, entity_id, project_entity_id)
    VALUES (${f.orgA}, ${task}, ${project})`);

  const small = await sample(2, task, destination);
  // Keep regular test runs within one 20-workspace DDL batch.
  await f.db.execute(sql`INSERT INTO public.organization (id, name, slug)
    SELECT 'budget-' || i, 'Budget', 'budget-' || i FROM generate_series(3, 20) i`);
  try {
    const large = await sample(20, task, destination);
    const budget = {
      actions: small.actions,
      local_actions: 0,
      deletion: { unrelated: 0 },
      move: { unrelated: 0 },
      title: { unrelated: 0 },
    };
    expect([small, large]).toMatchObject([budget, budget]);
  } finally {
    await f.db.execute(sql`DELETE FROM public.organization WHERE id LIKE 'budget-%'`);
  }
});
