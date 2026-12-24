import { workspaceSchemaName } from "../../core/objects/storage/names";
import { setupDatabase } from "../../testing/database/database";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();

test("task reads ignore the caller's search path and isolate an empty workspace", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Private" });
  const task = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Due",
    assigneeActorEntityId: f.alice,
    dueDate: "2020-01-01",
    status: "in_review",
  });
  await f.db.transaction(async (tx) => {
    const other = sql.identifier(workspaceSchemaName({ organizationId: f.orgB }));
    await tx.execute(sql`SET LOCAL search_path = ${other}, pg_catalog`);
    const [row] = await tx.execute(sql`
      SELECT public.workspace_task_status(${f.orgA}, ${task.entityId}) AS status,
        public.workspace_task_status(${f.orgB}, ${task.entityId}) AS foreign_status,
        (SELECT entity_id FROM public.workspace_due_tasks(${f.orgA}, ${f.alice}, current_date)) AS due,
        EXISTS (SELECT FROM public.workspace_due_tasks(${f.orgB}, ${f.alice}, current_date)) AS foreign_due
    `);
    expect(row).toEqual({
      status: "in_review",
      foreign_status: null,
      due: task.entityId,
      foreign_due: false,
    });
  });
});

test("task reads execute with the caller's database privileges", async () => {
  const rows = await f.db.execute(sql`
    SELECT prosecdef FROM pg_catalog.pg_proc
    WHERE oid IN (
      'public.workspace_task_status(text,uuid)'::regprocedure,
      'public.workspace_due_tasks(text,uuid,date)'::regprocedure
    )
  `);
  expect(rows.map((row) => row.prosecdef)).toEqual([false, false]);
});
