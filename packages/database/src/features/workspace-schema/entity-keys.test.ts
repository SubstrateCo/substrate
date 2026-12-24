import { workspaceSchemaName } from "../../core/objects/storage/names";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();
const a = sql.identifier(workspaceSchemaName({ organizationId: f.orgA }));
const b = sql.identifier(workspaceSchemaName({ organizationId: f.orgB }));

test("only real actors supply creator keys; retained CRM identities are scoped and typed", async () => {
  const ids = ["contact", "company", "contact_interaction", "actor"].map((type) => ({
    type,
    id: crypto.randomUUID(),
  }));
  for (const { type, id } of ids) {
    await f.db.execute(sql`INSERT INTO public.entities
      (organization_id, entity_id, entity_type, access_entity_id) VALUES (${f.orgA}, ${id}, ${type}, ${id})`);
  }
  const rows = await f.db.execute(sql`
    SELECT entity_type AS type, entity_id AS id FROM ${a}.entity_keys
    WHERE entity_type <> 'actor' AND access_entity_id = entity_id AND actor_entity_id IS NULL
  `);
  expect([...rows]).toEqual(expect.arrayContaining(ids.slice(0, 3)));
  const creators = await f.db.execute(sql`SELECT actor_entity_id FROM ${a}.entity_keys
    WHERE actor_entity_id IS NOT NULL ORDER BY actor_entity_id`);
  expect(creators.map((row) => row.actor_entity_id)).toEqual([f.alice, f.bob].sort());
  await f.db.execute(sql`DELETE FROM public.actors WHERE entity_id = ${f.bob}`);
  expect(
    await f.db.execute(sql`SELECT FROM ${a}.entity_keys WHERE entity_id = ${f.bob}`),
  ).toHaveLength(0);
  expect(
    await f.db.execute(sql`SELECT FROM ${b}.entity_keys WHERE actor_entity_id = ${f.outsider}`),
  ).toHaveLength(1);
});

test("direct projection mutations and reassignment across workspaces are rejected", async () => {
  const id = crypto.randomUUID();
  for (const mutation of [
    sql`INSERT INTO ${a}.entity_keys (organization_id, entity_id, entity_type, access_entity_id)
      VALUES (${f.orgA}, ${id}, 'project', ${id})`,
    sql`UPDATE ${a}.entity_keys SET entity_id = ${id} WHERE entity_id = ${f.bob}`,
    sql`DELETE FROM ${a}.entity_keys`,
    sql`TRUNCATE ${a}.entity_keys CASCADE`,
  ]) {
    expect(await rejection(f.db.execute(mutation))).toMatchObject({ cause: { code: "42501" } });
  }
  const project = await f.forActor(f.alice).projects.create({ name: "Bound" });
  expect(
    await rejection(
      f.db.execute(sql`UPDATE public.entities SET organization_id = ${f.orgB}
    WHERE entity_id = ${project.entityId}`),
    ),
  ).toMatchObject({ cause: { code: "23503" } });
  expect(
    await f.db.execute(sql`SELECT FROM ${b}.entity_keys WHERE entity_id = ${project.entityId}`),
  ).toHaveLength(0);
});

test("moves reject one-sided changes and hard deletes cascade across a whole subtree atomically", async () => {
  const r = f.forActor(f.alice);
  const source = await r.projects.create({ name: "From" });
  const destination = await r.projects.create({ name: "To" });
  const task = await r.tasks.create({ projectEntityId: source.entityId, title: "Root" });
  const child = await r.tasks.create({
    projectEntityId: source.entityId,
    parentTaskEntityId: task.entityId,
    title: "Child",
  });
  const ids = sql`(${task.entityId}, ${child.entityId})`;
  for (const mutation of [
    sql`UPDATE public.entities SET access_entity_id = ${destination.entityId} WHERE entity_id IN ${ids}`,
    sql`UPDATE ${a}.tasks SET project_entity_id = ${destination.entityId} WHERE entity_id IN ${ids}`,
    sql`DELETE FROM public.entities WHERE entity_id = ${task.entityId}`,
  ]) {
    expect(await rejection(f.db.execute(mutation))).toMatchObject({ cause: { code: "23503" } });
  }
  await r.tasks.move(task.entityId, source.entityId, destination.entityId, null);
  const aligned = sql`SELECT FROM ${a}.tasks t JOIN ${a}.entity_keys k USING (organization_id, entity_id)
    WHERE t.entity_id IN ${ids} AND k.access_entity_id = t.project_entity_id
      AND k.access_entity_id = ${destination.entityId}`;
  const remove = sql`DELETE FROM public.entities WHERE entity_id IN ${ids}`;
  const rollback = new Error("rollback");
  expect(
    await rejection(
      f.db.transaction(async (tx) => {
        await tx.execute(remove);
        expect(await tx.execute(sql`SELECT FROM ${a}.tasks`)).toHaveLength(0);
        throw rollback;
      }),
    ),
  ).toBe(rollback);
  expect(await f.db.execute(aligned)).toHaveLength(2);
  await f.db.execute(remove);
  expect(
    await f.db.execute(sql`SELECT FROM ${a}.entity_keys WHERE entity_id IN ${ids}`),
  ).toHaveLength(0);
  expect(await f.db.execute(sql`SELECT FROM ${a}.tasks`)).toHaveLength(0);
});

test("a concurrent domain insert cannot survive deletion of its shared identity", async () => {
  const id = crypto.randomUUID();
  await f.db.execute(sql`INSERT INTO public.entities
    (organization_id, entity_id, entity_type, access_entity_id) VALUES (${f.orgA}, ${id}, 'project', ${id})`);
  const [insert, deletion] = await Promise.allSettled([
    f.db.execute(
      sql`INSERT INTO ${a}.projects (organization_id, entity_id) VALUES (${f.orgA}, ${id})`,
    ),
    f.db.execute(sql`DELETE FROM public.entities WHERE entity_id = ${id}`),
  ]);
  expect(deletion.status).toBe("fulfilled");
  if (insert.status === "rejected")
    expect(insert.reason).toMatchObject({ cause: { code: "23503" } });
  expect(await f.db.execute(sql`SELECT FROM ${a}.projects WHERE entity_id = ${id}`)).toHaveLength(
    0,
  );
  expect(
    await f.db.execute(sql`SELECT FROM ${a}.entity_keys WHERE entity_id = ${id}`),
  ).toHaveLength(0);
});
