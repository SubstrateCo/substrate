import { columnDefinition } from "@substrate/contracts/tables/input";

import { setArchived } from "../../core/entities/archive";
import { entities } from "../../core/entities/schema";
import {
  objectExtensionFields,
  objectExtensionReferences,
  objectExtensionSchemas,
  objectExtensionValues,
} from "../../core/objects/extensions/schema";
import { workspaceValues } from "../../core/objects/storage/fields";
import { workspaceSchemaName } from "../../core/objects/storage/names";
import { RepositoryContext } from "../../core/repository-context";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { copyWorkspaceTables } from "./copy";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();
const schema = sql.identifier(workspaceSchemaName({ organizationId: f.orgA }));
const options = ["First", "Second"].map((name) => ({ id: crypto.randomUUID(), name }));
const field = (type: string, extra = {}) =>
  columnDefinition.parse({ id: crypto.randomUUID(), name: type, type, ...extra });
const stamp = field("datetime");
const hidden = field("checkbox");
const choices = field("multi_select", { options });
const reference = field("record", { types: ["task"] });
const taskFields = [hidden, choices, reference];
const labels = options.map((option) => option.id).reverse();

async function seed() {
  const organizationId = f.orgA;
  const ctx = new RepositoryContext(f.db, { organizationId, actorEntityId: f.alice });
  const project = await ctx.createEntity("project", { title: "Original" });
  const access = await ctx.requireAccess(project.entityId, "edit");
  const parent = await ctx.createChildEntity("task", access);
  const child = await ctx.createChildEntity("task", access);
  await f.db.execute(sql`
    INSERT INTO public.projects (organization_id, entity_id, description, task_configuration_revision)
    VALUES (${organizationId}, ${project.entityId}, 'Legacy', 12)
  `);
  await f.db.execute(sql`
    INSERT INTO public.tasks (organization_id, entity_id, project_entity_id, parent_task_entity_id,
      label_ids, source_thread_discussion, due_date)
    VALUES (${organizationId}, ${child.entityId}, ${project.entityId}, ${parent.entityId},
      ${sql.param(labels)}::uuid[], true, '2028-02-29'),
      (${organizationId}, ${parent.entityId}, ${project.entityId}, NULL, '{}', false, NULL)
  `);
  await setArchived(ctx, { entity: child }, true);
  for (const objectKey of ["task", "project"] as const) {
    await f.db.insert(objectExtensionSchemas).values({ organizationId, objectKey, revision: 5 });
    await f.db.insert(objectExtensionFields).values(
      (objectKey === "task" ? taskFields : [stamp]).map((definition) => ({
        organizationId,
        objectKey,
        fieldId: definition.id,
        owner: definition === hidden ? `project-task:${crypto.randomUUID()}` : "workspace",
        definition,
      })),
    );
  }
  await f.db.insert(objectExtensionValues).values([
    {
      organizationId,
      objectKey: "project",
      entityId: project.entityId,
      version: 3,
      values: { [stamp.id]: "2026-02-02T01:00:00+01:00" },
    },
    {
      organizationId,
      objectKey: "task",
      entityId: child.entityId,
      version: 7,
      values: { [hidden.id]: false, [choices.id]: labels },
    },
  ]);
  await f.db.insert(objectExtensionReferences).values({
    organizationId,
    objectKey: "task",
    fieldId: reference.id,
    entityId: child.entityId,
    referencedEntityId: parent.entityId,
    position: 0,
  });
  return { project, parent, child };
}

test("copy preserves archived children, hidden cells, versions and ordered references across retries", async () => {
  const { project, parent, child } = await seed();
  const outsider = new RepositoryContext(f.db, {
    organizationId: f.orgB,
    actorEntityId: f.outsider,
  });
  const other = await outsider.createEntity("project");
  await f.db.execute(sql`INSERT INTO public.projects (organization_id, entity_id)
    VALUES (${f.orgB}, ${other.entityId})`);
  const refs = await f.db.select().from(objectExtensionReferences);
  const headers = () => f.db.select().from(entities).orderBy(entities.entityId);
  const before = await headers();
  const copied = await copyWorkspaceTables(f.db, f.orgA);
  const retried = await copyWorkspaceTables(f.db, f.orgA);
  expect(copied).toEqual({ projects: 1, tasks: 2 });
  expect(retried).toEqual({ projects: 0, tasks: 0 });
  expect(await headers()).toEqual(before);
  expect(await f.db.select().from(objectExtensionReferences)).toEqual(refs);
  expect(
    await f.db.select().from(objectExtensionValues).orderBy(objectExtensionValues.version),
  ).toMatchObject([
    { entityId: project.entityId, version: 3, values: {} },
    { entityId: child.entityId, version: 7, values: {} },
  ]);
  expect([...(await f.db.execute(sql`SELECT entity_id FROM public.projects`))]).toEqual([
    { entity_id: other.entityId },
  ]);
  expect(await f.db.execute(sql`SELECT FROM public.tasks`)).toHaveLength(0);
  const [local] = await f.db.execute(sql`
    SELECT description, task_configuration_revision, extension_version,
      ${workspaceValues(f.orgA, "project", [stamp])} AS cells FROM ${schema}.projects
  `);
  expect(local).toEqual({
    description: "Legacy",
    task_configuration_revision: 12,
    extension_version: 3,
    cells: { [stamp.id]: "2026-02-02T00:00:00.000Z" },
  });
  const tasks = await f.db.execute(sql`
    SELECT entity_id, parent_task_entity_id, to_jsonb(label_ids) AS labels, due_date::text,
      source_thread_discussion, extension_version, ${workspaceValues(f.orgA, "task", taskFields)} AS cells
    FROM ${schema}.tasks ORDER BY extension_version
  `);
  expect([...tasks]).toEqual([
    {
      entity_id: parent.entityId,
      parent_task_entity_id: null,
      labels: [],
      due_date: null,
      source_thread_discussion: false,
      extension_version: 0,
      cells: {},
    },
    {
      entity_id: child.entityId,
      parent_task_entity_id: parent.entityId,
      labels,
      due_date: "2028-02-29",
      source_thread_discussion: true,
      extension_version: 7,
      cells: { [hidden.id]: false, [choices.id]: labels },
    },
  ]);
  await f.db.execute(sql`UPDATE ${schema}.tasks SET extension_version = 99`);
  expect((await rejection(copyWorkspaceTables(f.db, f.orgA))).message).toContain(
    "Invalid migrated task",
  );
});

test("a mixed workspace cannot overwrite a local project or clear source cells", async () => {
  const { project } = await seed();
  await f.db.execute(sql`
    INSERT INTO ${schema}.projects (organization_id, entity_id, description)
    VALUES (${f.orgA}, ${project.entityId}, 'Already local')
  `);
  expect((await rejection(copyWorkspaceTables(f.db, f.orgA))).message).toContain(
    "already contains local rows",
  );
  const [local] = await f.db.execute(sql`SELECT description FROM ${schema}.projects`);
  expect(local?.description).toBe("Already local");
  const [source] = await f.db.execute(sql`SELECT description FROM public.projects`);
  expect(source?.description).toBe("Legacy");
  const [anchor] = await f.db
    .select()
    .from(objectExtensionValues)
    .where(eq(objectExtensionValues.entityId, project.entityId));
  expect(anchor?.values).toEqual({ [stamp.id]: "2026-02-02T01:00:00+01:00" });
});

test("empty workspaces provision catalog columns once and can restart", async () => {
  const scope = { organizationId: f.orgA, objectKey: "task" as const };
  await f.db.insert(objectExtensionSchemas).values(scope);
  await f.db.insert(objectExtensionFields).values({
    ...scope,
    fieldId: choices.id,
    owner: "workspace",
    definition: choices,
  });
  await copyWorkspaceTables(f.db, f.orgA);
  expect(await copyWorkspaceTables(f.db, f.orgA)).toEqual({ projects: 0, tasks: 0 });
  expect(
    await f.db.execute(sql`SELECT ${workspaceValues(f.orgA, "task", [choices])} FROM ${schema}.tasks`),
  ).toHaveLength(0);
});

test("an unmapped task cell rolls back both copies and leaves source records intact", async () => {
  const { child } = await seed();
  await f.db
    .update(objectExtensionValues)
    .set({ values: { [crypto.randomUUID()]: 0 } })
    .where(eq(objectExtensionValues.entityId, child.entityId));
  const anchors = () =>
    f.db.select().from(objectExtensionValues).orderBy(objectExtensionValues.version);
  const before = await anchors();
  expect((await rejection(copyWorkspaceTables(f.db, f.orgA))).message).toContain(
    "task copy mismatch",
  );
  expect(await anchors()).toEqual(before);
  expect(await f.db.execute(sql`SELECT FROM public.projects`)).toHaveLength(1);
  expect(await f.db.execute(sql`SELECT FROM public.tasks`)).toHaveLength(2);
  expect(await f.db.execute(sql`SELECT FROM ${schema}.projects`)).toHaveLength(0);
  expect(await f.db.execute(sql`SELECT FROM ${schema}.tasks`)).toHaveLength(0);
});

test("a timestamp that would lose precision stays in the source", async () => {
  const { project } = await seed();
  const values = { [stamp.id]: "2026-02-02T01:00:00.1230001Z" };
  const source = eq(objectExtensionValues.entityId, project.entityId);
  await f.db.update(objectExtensionValues).set({ values }).where(source);
  expect((await rejection(copyWorkspaceTables(f.db, f.orgA))).message).toContain(
    "project copy mismatch",
  );
  const [anchor] = await f.db.select().from(objectExtensionValues).where(source);
  expect(anchor?.values).toEqual(values);
});
