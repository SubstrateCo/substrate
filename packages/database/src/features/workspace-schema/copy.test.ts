import { columnDefinition } from "@substrate/contracts/objects/fields";

import { setArchived } from "../../core/entities/archive";
import { entities } from "../../core/entities/schema";
import {
  objectExtensionFields,
  objectExtensionReferences,
  objectExtensionSchemas,
  objectExtensionValues,
} from "../../core/objects/extensions/schema";
import { workspaceValues } from "../../core/objects/storage/fields";
import { fieldColumnName, workspaceSchemaName } from "../../core/objects/storage/names";
import { RepositoryContext } from "../../core/repository-context";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { readObjectExtensions } from "../objects/extensions/repository";
import { copyWorkspaceTables } from "./copy";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();
const schema = sql.identifier(workspaceSchemaName({ organizationId: f.orgA }));
const options = [
  { id: "018fa81e-FF00-7000-8000-000000000001", name: "First" },
  { id: crypto.randomUUID(), name: "Second" },
];
const field = (type: string, extra = {}) =>
  columnDefinition.parse({ id: crypto.randomUUID(), name: type, type, ...extra });
const stamp = field("datetime");
const hidden = field("checkbox");
const choice = field("select", { options });
const choices = field("multi_select", { options });
const reference = field("record", { types: ["task"] });
const taskFields = [hidden, choice, choices, reference];
const selected = options.map((option) => option.id).reverse();
const labels = [crypto.randomUUID(), crypto.randomUUID()];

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
      values: { [hidden.id]: false, [choice.id]: options[0]!.id, [choices.id]: selected },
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
      cells: { [hidden.id]: false, [choice.id]: options[0]!.id, [choices.id]: selected },
    },
  ]);
});

test("copy preserves virtual lookup dependencies and live values across retries", async () => {
  const { parent, child } = await seed();
  const lookup = field("lookup", { referenceFieldId: reference.id, targetFieldId: "title" });
  await f.db.insert(objectExtensionFields).values({
    organizationId: f.orgA,
    objectKey: "task",
    fieldId: lookup.id,
    owner: "workspace",
    definition: lookup,
  });
  const catalog = () =>
    f.db.select().from(objectExtensionFields).orderBy(objectExtensionFields.fieldId);
  const before = await catalog();
  const references = await f.db.select().from(objectExtensionReferences);
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  await ctx.updateHeader(parent.entityId, { title: "Parent" });
  const read = () =>
    readObjectExtensions(ctx, {
      objectKey: "task",
      entityId: child.entityId,
      fieldIds: [lookup.id],
    });

  expect(await copyWorkspaceTables(f.db, f.orgA)).toEqual({ projects: 1, tasks: 2 });
  expect((await read()).values).toEqual({ [lookup.id]: { type: "lookup", values: ["Parent"] } });
  expect(await catalog()).toEqual(before);
  expect(await f.db.select().from(objectExtensionReferences)).toEqual(references);
  expect(
    await f.db.execute(sql`SELECT attname FROM pg_attribute
      WHERE attrelid = ${`${workspaceSchemaName({ organizationId: f.orgA })}.tasks`}::regclass
        AND attname IN (${fieldColumnName(lookup.id)}, ${fieldColumnName(reference.id)})
        AND NOT attisdropped`),
  ).toHaveLength(0);

  await ctx.updateHeader(parent.entityId, { title: "Renamed parent" });
  expect(await copyWorkspaceTables(f.db, f.orgA)).toEqual({ projects: 0, tasks: 0 });
  expect((await read()).values).toEqual({
    [lookup.id]: { type: "lookup", values: ["Renamed parent"] },
  });
});

test("retries preserve local edits ahead of a shared anchor and edits without an anchor", async () => {
  const { parent, child } = await seed();
  await copyWorkspaceTables(f.db, f.orgA);
  const column = sql.identifier(fieldColumnName(hidden.id));
  await f.db.execute(
    sql`UPDATE ${schema}.tasks SET extension_version = extension_version + 1, ${column} = true`,
  );
  await f.db.execute(sql`UPDATE ${schema}.projects SET extension_version = extension_version + 1`);
  expect(await copyWorkspaceTables(f.db, f.orgA)).toEqual({ projects: 0, tasks: 0 });
  const rows = await f.db.execute(sql`SELECT entity_id, extension_version, ${column} AS value
    FROM ${schema}.tasks ORDER BY extension_version`);
  expect([...rows]).toEqual([
    { entity_id: parent.entityId, extension_version: 1, value: true },
    { entity_id: child.entityId, extension_version: 8, value: true },
  ]);
  const [anchor] = await f.db
    .select()
    .from(objectExtensionValues)
    .where(eq(objectExtensionValues.entityId, child.entityId));
  expect(anchor).toMatchObject({ version: 7, values: {} });
});

test("retries reject a version behind its anchor and unversioned local cells", async () => {
  const { parent, child } = await seed();
  await copyWorkspaceTables(f.db, f.orgA);
  await f.db.execute(
    sql`UPDATE ${schema}.tasks SET extension_version = 6 WHERE entity_id = ${child.entityId}`,
  );
  expect((await rejection(copyWorkspaceTables(f.db, f.orgA))).message).toContain(child.entityId);
  await f.db.execute(
    sql`UPDATE ${schema}.tasks SET extension_version = 7 WHERE entity_id = ${child.entityId}`,
  );
  await f.db.execute(
    sql`UPDATE ${schema}.tasks SET ${sql.identifier(fieldColumnName(hidden.id))} = false WHERE entity_id = ${parent.entityId}`,
  );
  expect((await rejection(copyWorkspaceTables(f.db, f.orgA))).message).toContain(parent.entityId);
});

test("retries reject residual payloads and missing local rows without clearing anchors", async () => {
  const { child } = await seed();
  await copyWorkspaceTables(f.db, f.orgA);
  const anchor = eq(objectExtensionValues.entityId, child.entityId);
  const values = { [hidden.id]: true };
  await f.db.update(objectExtensionValues).set({ values }).where(anchor);
  expect((await rejection(copyWorkspaceTables(f.db, f.orgA))).message).toContain(child.entityId);
  expect((await f.db.select().from(objectExtensionValues).where(anchor))[0]?.values).toEqual(
    values,
  );
  await f.db.update(objectExtensionValues).set({ values: {} }).where(anchor);
  await f.db.execute(sql`DELETE FROM ${schema}.tasks WHERE entity_id = ${child.entityId}`);
  expect((await rejection(copyWorkspaceTables(f.db, f.orgA))).message).toContain(child.entityId);
  expect(await f.db.select().from(objectExtensionValues).where(anchor)).toHaveLength(1);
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

test("empty workspaces provision catalog columns only when a new binding is created", async () => {
  const scope = { organizationId: f.orgA, objectKey: "task" as const };
  await f.db.insert(objectExtensionSchemas).values(scope);
  await f.db.insert(objectExtensionFields).values({
    ...scope,
    fieldId: choices.id,
    owner: "workspace",
    definition: choices,
  });
  await f.db.execute(
    sql`ALTER TABLE ${schema}.tasks DROP COLUMN ${sql.identifier(fieldColumnName(choices.id))}`,
  );
  expect((await rejection(copyWorkspaceTables(f.db, f.orgA))).message).toContain(
    fieldColumnName(choices.id),
  );
  await f.db.execute(sql`DELETE FROM public.workspace_schemas WHERE organization_id = ${f.orgA}`);
  await copyWorkspaceTables(f.db, f.orgA);
  expect(await copyWorkspaceTables(f.db, f.orgA)).toEqual({ projects: 0, tasks: 0 });
  expect(
    await f.db.execute(
      sql`SELECT ${workspaceValues(f.orgA, "task", [choices])} FROM ${schema}.tasks`,
    ),
  ).toHaveLength(0);
  await f.db
    .update(objectExtensionSchemas)
    .set({ retiredFieldIds: [choices.id] })
    .where(eq(objectExtensionSchemas.organizationId, f.orgA));
  await f.db.execute(
    sql`ALTER TABLE ${schema}.tasks DROP COLUMN ${sql.identifier(fieldColumnName(choices.id))}`,
  );
  expect((await rejection(copyWorkspaceTables(f.db, f.orgA))).message).toContain(
    fieldColumnName(choices.id),
  );
  expect(
    await f.db.execute(sql`SELECT FROM pg_attribute
    WHERE attrelid = ${`${workspaceSchemaName({ organizationId: f.orgA })}.tasks`}::regclass
      AND attname = ${fieldColumnName(choices.id)}`),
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

test("reject wrong field types before copying, roll back new columns, then retry after repair", async () => {
  await seed();
  const name = sql.identifier(fieldColumnName(choices.id));
  // Simulate pre-trigger catalog rows with missing or incompatible physical columns.
  await f.db.execute(
    sql`ALTER TABLE ${schema}.projects DROP COLUMN ${sql.identifier(fieldColumnName(stamp.id))}`,
  );
  await f.db.execute(sql`ALTER TABLE ${schema}.tasks DROP COLUMN ${name}`);
  await f.db.execute(sql`ALTER TABLE ${schema}.tasks ADD COLUMN ${name} uuid[]`);
  expect((await rejection(copyWorkspaceTables(f.db, f.orgA))).message).toBe(
    `Unexpected workspace task column: ${fieldColumnName(choices.id)}`,
  );
  const added = await f.db.execute(sql`
    SELECT FROM information_schema.columns
    WHERE table_schema = ${workspaceSchemaName({ organizationId: f.orgA })}
      AND table_name = 'projects' AND column_name = ${fieldColumnName(stamp.id)}
  `);
  expect(added).toHaveLength(0);
  expect(await f.db.execute(sql`SELECT FROM public.projects`)).toHaveLength(1);
  await f.db.execute(sql`ALTER TABLE ${schema}.tasks DROP COLUMN ${name}`);
  const repaired = await f.db.transaction((tx) => copyWorkspaceTables(tx, f.orgA), {
    isolationLevel: "repeatable read",
  });
  expect(repaired).toEqual({ projects: 1, tasks: 2 });
});

test("empty tables reject unknown columns even without any field definitions", async () => {
  const unknown = fieldColumnName(crypto.randomUUID());
  await f.db.execute(
    sql`ALTER TABLE ${schema}.projects ADD COLUMN ${sql.identifier(unknown)} text`,
  );
  expect((await rejection(copyWorkspaceTables(f.db, f.orgA))).message).toContain(unknown);
});

test("cleanup refuses a foreign key that could cascade deletion to dependent records", async () => {
  await seed();
  await f.db.execute(sql`ALTER TABLE ${schema}.tasks ADD CONSTRAINT legacy_cascade
    FOREIGN KEY (entity_id) REFERENCES public.tasks (entity_id) ON DELETE CASCADE`);
  try {
    const error = await rejection(copyWorkspaceTables(f.db, f.orgA));
    expect(error.message).toContain("legacy_cascade");
    expect(await f.db.execute(sql`SELECT FROM public.tasks`)).toHaveLength(2);
  } finally {
    await f.db.execute(sql`ALTER TABLE ${schema}.tasks DROP CONSTRAINT legacy_cascade`);
  }
});

test("an outer read committed transaction cannot weaken the maintenance snapshot", async () => {
  await seed();
  const error = await rejection(
    f.db.transaction((tx) => copyWorkspaceTables(tx, f.orgA), { isolationLevel: "read committed" }),
  );
  expect(error.message).toContain("repeatable read");
  expect(await f.db.execute(sql`SELECT FROM public.tasks`)).toHaveLength(2);
});

test("restart rejects native default drift and unexpected field nullability", async () => {
  await seed();
  await copyWorkspaceTables(f.db, f.orgA);
  await f.db.execute(sql`ALTER TABLE ${schema}.tasks ALTER COLUMN status SET DEFAULT 'other'`);
  const drift = await rejection(copyWorkspaceTables(f.db, f.orgA));
  expect(drift.message).toContain("status");
  await f.db.execute(
    sql`ALTER TABLE ${schema}.tasks ALTER COLUMN status SET DEFAULT 'not_started'`,
  );
  const name = sql.identifier(fieldColumnName(stamp.id));
  await f.db.execute(sql`ALTER TABLE ${schema}.projects ALTER COLUMN ${name} SET NOT NULL`);
  const invalid = await rejection(copyWorkspaceTables(f.db, f.orgA));
  expect(invalid.message).toContain(fieldColumnName(stamp.id));
});

test("a local project and public task in different domains still block the whole copy", async () => {
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const local = await ctx.createEntity("project");
  await f.db.execute(sql`INSERT INTO ${schema}.projects (organization_id, entity_id)
    VALUES (${f.orgA}, ${local.entityId})`);
  await seed();
  expect((await rejection(copyWorkspaceTables(f.db, f.orgA))).message).toContain(
    "already contains local rows",
  );
  expect(await f.db.execute(sql`SELECT FROM public.tasks`)).toHaveLength(2);
  expect(await f.db.execute(sql`SELECT FROM ${schema}.tasks`)).toHaveLength(0);
});

test("an orphaned extension anchor blocks cleanup", async () => {
  const { child } = await seed();
  await f.db.execute(sql`DELETE FROM public.tasks WHERE entity_id = ${child.entityId}`);
  expect((await rejection(copyWorkspaceTables(f.db, f.orgA))).message).toContain(child.entityId);
  const [anchor] = await f.db
    .select()
    .from(objectExtensionValues)
    .where(eq(objectExtensionValues.entityId, child.entityId));
  expect(anchor?.values[hidden.id]).toBe(false);
  expect(await f.db.execute(sql`SELECT FROM public.projects`)).toHaveLength(1);
});
