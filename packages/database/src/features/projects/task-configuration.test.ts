import {
  standardTaskConfiguration,
  type ProjectTaskConfiguration,
} from "@substrate/contracts/tasks/configuration";

import { entities } from "../../core/entities/schema";
import { objectExtensionFields, objectExtensionValues } from "../../core/objects/extensions/schema";
import { fieldColumnName } from "../../core/objects/storage/names";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { changeObjectFieldAvailability } from "../objects/field-availability";
import { objectVariantCatalogs, objectVariantRecords } from "../objects/variants/schema";
import { workspaceTasks } from "../tasks/tasks.schema";
import { workspaceProjects } from "./schema";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();
async function taskField(taskId: string, fieldId: string) {
  const tasks = workspaceTasks(f.orgA);
  const [row] = await f.db
    .select({
      value: sql`${sql.identifier(fieldColumnName(fieldId))}`,
      version: sql`extension_version`,
    })
    .from(tasks)
    .where(eq(tasks.entityId, taskId));
  return row;
}
const input = ({
  canEdit: _canEdit,
  lookupTargets: _lookupTargets,
  extensionSchemaVersion: _extensionSchemaVersion,
  catalogRevision: _catalogRevision,
  revision,
  ...configuration
}: ProjectTaskConfiguration) => ({
  ...structuredClone(configuration),
  expectedRevision: revision,
});

async function setup() {
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Configuration" });
  return {
    repos,
    id: project.entityId,
    configuration: await repos.projects.taskConfiguration(project.entityId),
  };
}

test("new projects have implicit Standard without catalogs, backfills, or writes on read", async () => {
  const { id, configuration } = await setup();
  expect(configuration).toEqual({ ...standardTaskConfiguration(id), canEdit: true });
  expect(await f.db.select().from(objectVariantCatalogs)).toHaveLength(0);
  expect(await f.db.select().from(objectVariantRecords)).toHaveLength(0);
  expect((await f.db.select().from(workspaceProjects(f.orgA)))[0]?.taskConfiguration).toBeNull();
});

test("project UUID case does not change configuration identity, field ownership, or access", async () => {
  const { repos, id, configuration } = await setup();
  const uppercase = id.toUpperCase();
  expect(await repos.projects.taskConfiguration(uppercase)).toEqual(configuration);
  const update = input(configuration);
  const fieldId = crypto.randomUUID();
  update.fields.push({ id: fieldId, name: "Estimate", type: "number" });
  update.catalog.variants[0]!.fields.push({ fieldId });
  const saved = await repos.projects.publishTaskConfiguration(uppercase, update);
  expect(saved.fields).toEqual(update.fields);
  expect(await repos.projects.taskConfiguration(id)).toEqual(saved);
  const [field] = await f.db.select().from(objectExtensionFields);
  expect(field?.owner).toBe(`project-task:${id}`);
  expect(
    await rejection(f.forActor(f.bob).projects.publishTaskConfiguration(uppercase, input(saved))),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(objectVariantRecords)).toHaveLength(0);
});

test("project relation fields round trip without allowing a target or cardinality change", async () => {
  const { repos, id, configuration } = await setup();
  const update = input(configuration);
  const field = {
    id: crypto.randomUUID(),
    name: "Customers",
    type: "relation" as const,
    target: "contact" as const,
    multiple: true,
  };
  update.fields.push(field);
  update.catalog.variants[0]!.fields.push({ fieldId: field.id });
  const saved = await repos.projects.publishTaskConfiguration(id, update);
  expect(saved.fields).toEqual([field]);
  expect(
    saved.lookupTargets?.find((item) => item.referenceFieldId === field.id)?.fields.length,
  ).toBeGreaterThan(0);
  for (const change of [{ multiple: false }, { target: "company" as const }]) {
    const edit = input(saved);
    edit.fields = [{ ...field, ...change }];
    expect(await rejection(repos.projects.publishTaskConfiguration(id, edit))).toBeInstanceOf(
      ValidationError,
    );
  }
});

test("project People fields remain optional and cannot make an actor a lookup target", async () => {
  const { repos, id, configuration } = await setup();
  const update = input(configuration);
  const field = {
    id: crypto.randomUUID(),
    name: "Reviewer",
    type: "people" as const,
    multiple: false,
  };
  update.fields.push(field);
  update.catalog.variants[0]!.fields.push({ fieldId: field.id, required: true });
  expect(await rejection(repos.projects.publishTaskConfiguration(id, update))).toBeInstanceOf(
    ValidationError,
  );
  update.catalog.variants[0]!.fields = [{ fieldId: field.id }];
  const saved = await repos.projects.publishTaskConfiguration(id, update);
  expect(saved.fields).toEqual([field]);
  const edit = input(saved);
  const lookup = {
    type: "lookup" as const,
    id: crypto.randomUUID(),
    name: "Invalid",
    referenceFieldId: field.id,
    targetFieldId: "name",
  };
  edit.fields.push(lookup);
  edit.catalog.variants[0]!.fields.push({ fieldId: lookup.id });
  expect(await rejection(repos.projects.publishTaskConfiguration(id, edit))).toBeInstanceOf(
    ValidationError,
  );
  const task = await repos.tasks.create({ projectEntityId: id, title: "Review" });
  const result = await repos.relations.patch({
    expectedValues: { [field.id]: [] },
    objectKey: "task",
    entityId: task.entityId,
    expectedSchemaVersion: saved.extensionSchemaVersion,
    expectedVersion: 0,
    set: { [field.id]: [f.bob] },
  });
  expect(result.values[field.id]).toMatchObject([{ entityId: f.bob, entityType: "actor" }]);
  expect(await rejection(f.forActor(f.bob).tasks.get(task.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("publication preserves saved field IDs independently of layout visibility", async () => {
  const { repos, id, configuration } = await setup();
  const update = input(configuration);
  const fieldId = crypto.randomUUID();
  update.fields.push({ id: fieldId, name: "Country", type: "text" });
  update.catalog.variants[0]!.fields.push({ fieldId });
  const saved = await repos.projects.publishTaskConfiguration(id, update);
  const omitted = input(saved);
  omitted.fields = [];
  expect(await rejection(repos.projects.publishTaskConfiguration(id, omitted))).toBeInstanceOf(
    ValidationError,
  );
  const replacement = input(saved);
  const newId = crypto.randomUUID();
  replacement.fields[0]!.id = newId;
  replacement.catalog.variants[0]!.fields = [{ fieldId: newId }];
  expect(await rejection(repos.projects.publishTaskConfiguration(id, replacement))).toBeInstanceOf(
    ValidationError,
  );
  expect(await repos.projects.taskConfiguration(id)).toEqual(saved);
  const edit = input(saved);
  edit.fields[0]!.name = "Region";
  edit.layouts[0]!.sections[0]!.items = ["priority", "description"];
  expect(await repos.projects.publishTaskConfiguration(id, edit)).toMatchObject({
    fields: edit.fields,
    layouts: edit.layouts,
  });
});

test("an empty project creates its first configured scalar task with the response schema version", async () => {
  const { repos, id, configuration } = await setup();
  const update = input(configuration);
  const fieldId = crypto.randomUUID();
  update.fields.push({ id: fieldId, name: "Estimate", type: "number" });
  update.catalog.variants[0]!.fields.push({ fieldId });
  await repos.projects.publishTaskConfiguration(id, update);
  const other = await repos.projects.create({ name: "Other private fields" });
  const otherUpdate = input(await repos.projects.taskConfiguration(other.entityId));
  const privateFieldId = crypto.randomUUID();
  otherUpdate.fields.push({ id: privateFieldId, name: "Private note", type: "text" });
  otherUpdate.catalog.variants[0]!.fields.push({ fieldId: privateFieldId });
  const otherSaved = await repos.projects.publishTaskConfiguration(other.entityId, otherUpdate);
  const rename = input(otherSaved);
  rename.fields[0]!.name = "Private notes";
  await repos.projects.publishTaskConfiguration(other.entityId, rename);
  const latest = await repos.projects.taskConfiguration(id);
  expect(latest.extensionSchemaVersion).toBe(3);
  expect(latest.revision).toBe(2);
  expect(latest.catalogRevision).toBe(1);
  expect(latest.fields).toEqual([{ id: fieldId, name: "Estimate", type: "number" }]);
  expect(await repos.tasks.list(id)).toEqual([]);
  expect(
    await rejection(
      repos.tasks.create({
        projectEntityId: id,
        title: "Wrong version",
        variantExtensions: {
          expectedSchemaVersion: latest.revision,
          expectedVersion: 0,
          set: { [fieldId]: 0 },
        },
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  const task = await repos.tasks.create({
    projectEntityId: id,
    title: "First configured task",
    variant: {
      variantId: latest.catalog.defaultVariantId,
      expectedRevision: latest.catalogRevision,
      expectedVersion: 0,
    },
    variantExtensions: {
      expectedSchemaVersion: latest.extensionSchemaVersion,
      expectedVersion: 0,
      set: { [fieldId]: 0 },
    },
  });
  expect((await repos.tasks.list(id)).map((task) => task.entityId)).toEqual([task.entityId]);
  expect(await taskField(task.entityId, fieldId)).toEqual({ value: 0, version: 1 });
  expect(await f.db.select().from(objectExtensionValues)).toHaveLength(0);
});

test.each([false, true])(
  "a layout-only edit preserves task creation's catalog revision (configured: %s)",
  async (configured) => {
    const { repos, id, configuration } = await setup();
    let before = configuration;
    const fieldId = crypto.randomUUID();
    if (configured) {
      const update = input(configuration);
      update.fields.push({ id: fieldId, name: "Estimate", type: "number" });
      update.catalog.variants[0]!.fields.push({ fieldId });
      before = await repos.projects.publishTaskConfiguration(id, update);
    }
    const layout = input(before);
    layout.layouts[0]!.name = "Focused";
    const latest = await repos.projects.publishTaskConfiguration(id, layout);
    expect(latest.revision).toBe(before.revision + 1);
    expect(latest.catalogRevision).toBe(configured ? 1 : 0);
    expect(latest.catalogRevision).toBeLessThan(latest.revision);
    const task = await repos.tasks.create({
      projectEntityId: id,
      title: "Created after layout save",
      variant: {
        variantId: latest.catalog.defaultVariantId,
        stateId: latest.catalog.lifecycles[0]!.initialStateId,
        expectedRevision: latest.catalogRevision,
        expectedVersion: 0,
      },
      variantExtensions: configured
        ? {
            expectedSchemaVersion: latest.extensionSchemaVersion,
            expectedVersion: 0,
            set: { [fieldId]: 0 },
          }
        : undefined,
    });
    expect((await repos.tasks.list(id)).map((task) => task.entityId)).toEqual([task.entityId]);
    expect(task.status).toBe("not_started");
    if (configured)
      expect(await taskField(task.entityId, fieldId)).toEqual({ value: 0, version: 1 });
  },
);

test("layout-only publication persists assignments and positions but does not activate lifecycle rules", async () => {
  const { repos, id, configuration } = await setup();
  const update = input(configuration);
  update.layouts[0]!.name = "Focused";
  update.layouts[0]!.sections[0]!.items = ["description", "status"];
  update.positions[configuration.catalog.defaultVariantId!] = { x: 45, y: -20 };
  const saved = await repos.projects.publishTaskConfiguration(id, update);
  expect(saved.revision).toBe(1);
  expect(saved.layouts).toEqual(update.layouts);
  expect(saved.positions).toEqual(update.positions);
  expect(await f.db.select().from(objectVariantCatalogs)).toHaveLength(0);
  expect(await f.db.select().from(objectVariantRecords)).toHaveLength(0);
});

test("priority retirement invalidates saved and implicit layouts without clearing assignments", async () => {
  const { repos, id, configuration } = await setup();
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const task = await repos.tasks.create({
    projectEntityId: id,
    title: "Assigned",
    priority: "high",
    assigneeActorEntityId: f.alice,
  });
  const other = await repos.projects.create({ name: "Implicit" });
  const implicit = await repos.projects.taskConfiguration(other.entityId);
  const edit = input(configuration);
  const section = edit.layouts[0]!.sections[0]!;
  section.items = ["priority", "assignee", "description"];
  const placement = { x: 3, y: 1, w: 4, h: 2 };
  section.placements = { priority: placement };
  const saved = await repos.projects.publishTaskConfiguration(id, edit);
  const field = { objectKey: "task", fieldId: "priority" } as const;
  await changeObjectFieldAvailability(ctx, {
    ...field,
    action: "retire",
    expectedSchemaVersion: 0,
  });
  const active = await repos.projects.taskConfiguration(id);
  const created = await repos.projects.create({ name: "While hidden" });
  const filtered = await repos.projects.taskConfiguration(created.entityId);
  expect(filtered.revision).toBeGreaterThan(0);
  expect(filtered.layouts[0]!.sections[0]!.items).not.toContain("priority");
  expect(active.revision).toBeGreaterThan(saved.revision);
  expect(active.layouts[0]!.sections[0]!.items).toEqual(["assignee", "description"]);
  expect(active.layouts[0]!.sections[0]!.placements?.priority).toBeUndefined();
  expect(
    (await repos.projects.taskConfiguration(other.entityId)).layouts[0]!.sections[0]!.items,
  ).not.toContain("priority");
  expect(
    await rejection(repos.projects.publishTaskConfiguration(other.entityId, input(implicit))),
  ).toBeInstanceOf(ConflictError);
  expect(await rejection(repos.projects.publishTaskConfiguration(id, input(saved)))).toBeInstanceOf(
    ConflictError,
  );
  expect(
    await rejection(
      repos.projects.publishTaskConfiguration(id, {
        ...input(saved),
        expectedRevision: active.revision,
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  const next = input(active);
  next.layouts[0]!.sections[0]!.name = "Edited";
  const published = await repos.projects.publishTaskConfiguration(id, next);
  await changeObjectFieldAvailability(ctx, {
    ...field,
    action: "restore",
    expectedSchemaVersion: 1,
  });
  expect(
    await rejection(repos.projects.publishTaskConfiguration(created.entityId, input(filtered))),
  ).toBeInstanceOf(ConflictError);
  expect(
    await rejection(repos.projects.publishTaskConfiguration(other.entityId, input(implicit))),
  ).toBeInstanceOf(ConflictError);
  expect(
    await rejection(repos.projects.publishTaskConfiguration(id, input(published))),
  ).toBeInstanceOf(ConflictError);
  const restored = await repos.projects.taskConfiguration(id);
  expect(restored.layouts[0]!.sections[0]).toEqual({ ...section, name: "Edited" });
  expect(restored.catalogRevision).toBe(0);
  expect((await repos.tasks.get(task.entityId)).assigneeActorEntityId).toBe(f.alice);
  expect((await repos.tasks.get(task.entityId)).priority).toBe("high");
});

test("stale and racing editor publications cannot overwrite a configuration", async () => {
  const { repos, id, configuration } = await setup();
  const results = await Promise.allSettled([
    repos.projects.publishTaskConfiguration(id, input(configuration)),
    repos.projects.publishTaskConfiguration(id, input(configuration)),
  ]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(results.filter((result) => result.status === "rejected")[0]).toMatchObject({
    reason: expect.any(ConflictError),
  });
  expect(
    await rejection(repos.projects.publishTaskConfiguration(id, input(configuration))),
  ).toBeInstanceOf(ConflictError);
  expect((await repos.projects.taskConfiguration(id)).revision).toBe(1);
});

test("workflow status positions persist while unknown editor nodes are rejected atomically", async () => {
  const { repos, id, configuration } = await setup();
  const update = input(configuration);
  const stateId = configuration.catalog.lifecycles[0]!.states[1]!.id;
  update.positions[stateId] = { x: 260, y: 80 };
  const saved = await repos.projects.publishTaskConfiguration(id, update);
  expect((await repos.projects.taskConfiguration(id)).positions).toEqual({
    [stateId]: { x: 260, y: 80 },
  });
  const invalid = input(saved);
  invalid.positions[crypto.randomUUID()] = { x: 1, y: 2 };
  expect(await rejection(repos.projects.publishTaskConfiguration(id, invalid))).toMatchObject({
    message: "Unknown editor node.",
  });
  expect(await repos.projects.taskConfiguration(id)).toEqual(saved);
});

test("configuration reads and writes respect project access, ownership, archive and organization", async () => {
  const { repos, id, configuration } = await setup();
  const bob = f.forActor(f.bob);
  expect(await rejection(bob.projects.taskConfiguration(id))).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(f.forActor(f.outsider, f.orgB).projects.taskConfiguration(id)),
  ).toBeInstanceOf(AccessDeniedError);
  await repos.permissions.grant({ entityId: id, actorEntityId: f.bob, level: "edit" });
  expect((await bob.projects.taskConfiguration(id)).canEdit).toBe(false);
  expect(
    await rejection(bob.projects.publishTaskConfiguration(id, input(configuration))),
  ).toBeInstanceOf(AccessDeniedError);
  await repos.permissions.grant({ entityId: id, actorEntityId: f.bob, level: "owner" });
  expect((await bob.projects.publishTaskConfiguration(id, input(configuration))).revision).toBe(1);
  await f.db.update(entities).set({ archivedAt: new Date() }).where(eq(entities.entityId, id));
  const archived = await repos.projects.taskConfiguration(id);
  expect(archived.canEdit).toBe(false);
  expect(
    await rejection(repos.projects.publishTaskConfiguration(id, input(archived))),
  ).toBeInstanceOf(ValidationError);
});

test("project fields use shared extensions and can be added after initial publication without backfill", async () => {
  const { repos, id, configuration } = await setup();
  const task = await repos.tasks.create({ projectEntityId: id, title: "Existing" });
  const update = input(configuration);
  const fieldId = crypto.randomUUID();
  update.fields.push({ id: fieldId, name: "Estimate", type: "number" });
  update.catalog.variants[0]!.fields.push({ fieldId });
  const saved = await repos.projects.publishTaskConfiguration(id, update);
  expect(saved.fields).toEqual(update.fields);
  expect((await f.db.select().from(objectExtensionFields))[0]).toMatchObject({
    owner: `project-task:${id}`,
    definition: { id: fieldId, type: "number" },
  });
  expect(await f.db.select().from(objectVariantRecords)).toHaveLength(0);
  expect((await repos.tasks.get(task.entityId)).title).toBe("Existing");
  const next = input(saved);
  const booleanId = crypto.randomUUID();
  next.fields.push({ id: booleanId, name: "Reviewed", type: "boolean" });
  next.catalog.variants[0]!.fields.push({ fieldId: booleanId });
  const twice = await repos.projects.publishTaskConfiguration(id, next);
  expect(twice.fields).toEqual(expect.arrayContaining(next.fields));
  expect(await f.db.select().from(objectVariantRecords)).toHaveLength(0);
});

test("custom field provisioning needs admin as well as owner and rolls back editor changes", async () => {
  const { repos, id, configuration } = await setup();
  await repos.permissions.grant({ entityId: id, actorEntityId: f.bob, level: "owner" });
  const update = input(configuration);
  const fieldId = crypto.randomUUID();
  update.fields.push({ id: fieldId, name: "Extra", type: "text" });
  update.catalog.variants[0]!.fields.push({ fieldId });
  expect(
    await rejection(f.forActor(f.bob).projects.publishTaskConfiguration(id, update)),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(objectExtensionFields)).toHaveLength(0);
  expect(await f.db.select().from(objectVariantCatalogs)).toHaveLength(0);
  expect((await repos.projects.taskConfiguration(id)).revision).toBe(0);
});

test("unknown layout references and duplicate fields fail atomically", async () => {
  const { repos, id, configuration } = await setup();
  const invalid = input(configuration);
  invalid.layoutByVariant[configuration.catalog.defaultVariantId!] = crypto.randomUUID();
  expect(await rejection(repos.projects.publishTaskConfiguration(id, invalid))).toBeInstanceOf(
    ValidationError,
  );
  const duplicate = input(configuration);
  const field = { id: crypto.randomUUID(), name: "Duplicate", type: "text" as const };
  duplicate.fields.push(field, field);
  expect(await rejection(repos.projects.publishTaskConfiguration(id, duplicate))).toBeInstanceOf(
    ValidationError,
  );
  expect((await repos.projects.taskConfiguration(id)).revision).toBe(0);
});

test("another project's fields cannot be attached, renamed, or leaked in configuration reads", async () => {
  const { repos, id, configuration } = await setup();
  const update = input(configuration);
  const fieldId = crypto.randomUUID();
  update.fields.push({ id: fieldId, name: "Private estimate", type: "number" });
  update.catalog.variants[0]!.fields.push({ fieldId });
  await repos.projects.publishTaskConfiguration(id, update);
  const other = await repos.projects.create({ name: "Other" });
  const second = await repos.projects.taskConfiguration(other.entityId);
  expect(second.fields).toEqual([]);
  const attach = input(second);
  attach.fields = update.fields;
  attach.catalog.variants[0]!.fields.push({ fieldId });
  expect(
    await rejection(repos.projects.publishTaskConfiguration(other.entityId, attach)),
  ).toBeInstanceOf(ValidationError);
  expect((await repos.projects.taskConfiguration(other.entityId)).fields).toEqual([]);
});

test("workflow additions and layout reassignment preserve selected lifecycle bindings", async () => {
  const { repos, id, configuration } = await setup();
  const update = input(configuration);
  update.catalog.lifecycles[0]!.name = "Standard renamed";
  const saved = await repos.projects.publishTaskConfiguration(id, update);
  const next = input(saved);
  const workflowId = crypto.randomUUID();
  const stateId = crypto.randomUUID();
  const variantId = crypto.randomUUID();
  const layoutId = crypto.randomUUID();
  next.layouts.push({ id: layoutId, name: "Review form", sections: [] });
  next.catalog.lifecycles.push({
    id: workflowId,
    name: "Review",
    initialStateId: stateId,
    states: [{ id: stateId, name: "Reviewing", category: "in_progress" }],
  });
  next.catalog.variants.push({
    id: variantId,
    name: "Review task",
    fields: [],
    lifecycleId: workflowId,
  });
  next.layoutByVariant[variantId] = layoutId;
  const published = await repos.projects.publishTaskConfiguration(id, next);
  expect(published.catalog.lifecycles).toEqual(next.catalog.lifecycles);
  expect(published.layoutByVariant[variantId]).toBe(layoutId);
  const task = await repos.tasks.create({ projectEntityId: id, title: "Assigned" });
  await f.db
    .insert(objectVariantRecords)
    .values({
      organizationId: f.orgA,
      objectKey: "task",
      scopeId: id,
      entityId: task.entityId,
      variantId,
      stateId,
      revision: 2,
    })
    .onConflictDoUpdate({
      target: objectVariantRecords.entityId,
      set: { variantId, stateId },
    });
  const rebound = input(published);
  rebound.catalog.variants.find((variant) => variant.id === variantId)!.lifecycleId =
    rebound.catalog.lifecycles[0]!.id;
  expect(await rejection(repos.projects.publishTaskConfiguration(id, rebound))).toBeInstanceOf(
    ValidationError,
  );
  expect((await repos.projects.taskConfiguration(id)).catalog).toEqual(published.catalog);
});

test("invalid catalog publication rolls back new shared field definitions and editor revisions", async () => {
  const { repos, id, configuration } = await setup();
  const update = input(configuration);
  const fieldId = crypto.randomUUID();
  update.fields.push({ id: fieldId, name: "Estimate", type: "number" });
  update.catalog.variants[0]!.fields.push({ fieldId, defaultValue: "not a number" });
  expect(await rejection(repos.projects.publishTaskConfiguration(id, update))).toBeInstanceOf(
    ValidationError,
  );
  expect(await f.db.select().from(objectExtensionFields)).toHaveLength(0);
  expect((await repos.projects.taskConfiguration(id)).revision).toBe(0);
  update.catalog.variants[0]!.fields = [{ fieldId }];
  expect((await repos.projects.publishTaskConfiguration(id, update)).fields).toEqual(update.fields);
});

test("first publication preserves implicit Standard bindings and requirements atomically", async () => {
  const { repos, id, configuration } = await setup();
  const task = await repos.tasks.create({
    projectEntityId: id,
    title: "Existing",
    status: "in_review",
  });
  const rebound = input(configuration);
  const lifecycleId = crypto.randomUUID();
  const stateId = crypto.randomUUID();
  rebound.catalog.lifecycles.push({
    id: lifecycleId,
    name: "Replacement",
    initialStateId: stateId,
    states: [{ id: stateId, name: "Review", category: "in_review" }],
  });
  rebound.catalog.variants[0]!.lifecycleId = lifecycleId;
  expect(await rejection(repos.projects.publishTaskConfiguration(id, rebound))).toBeInstanceOf(
    ValidationError,
  );
  const removed = input(configuration);
  removed.catalog.variants = [];
  delete removed.catalog.defaultVariantId;
  removed.layoutByVariant = {};
  expect(await rejection(repos.projects.publishTaskConfiguration(id, removed))).toBeInstanceOf(
    ValidationError,
  );
  const recategorized = input(configuration);
  recategorized.catalog.lifecycles[0]!.states[0]!.category = "in_progress";
  expect(
    await rejection(repos.projects.publishTaskConfiguration(id, recategorized)),
  ).toBeInstanceOf(ValidationError);
  const required = input(configuration);
  const fieldId = crypto.randomUUID();
  required.fields.push({ id: fieldId, name: "Required", type: "text" });
  required.catalog.variants[0]!.fields.push({ fieldId, required: true });
  expect(await rejection(repos.projects.publishTaskConfiguration(id, required))).toBeInstanceOf(
    ValidationError,
  );
  const stateRequired = input(configuration);
  stateRequired.fields.push({ id: fieldId, name: "Required", type: "text" });
  stateRequired.catalog.variants[0]!.fields.push({ fieldId });
  stateRequired.catalog.lifecycles[0]!.states.find(
    (state) => state.category === "in_review",
  )!.requiredFieldIds = [fieldId];
  expect(
    await rejection(repos.projects.publishTaskConfiguration(id, stateRequired)),
  ).toBeInstanceOf(ValidationError);
  expect(await f.db.select().from(objectExtensionFields)).toHaveLength(0);
  expect(await f.db.select().from(objectVariantCatalogs)).toHaveLength(0);
  expect(await f.db.select().from(objectVariantRecords)).toHaveLength(0);
  expect((await repos.projects.taskConfiguration(id)).revision).toBe(0);
  expect(await repos.tasks.get(task.entityId)).toMatchObject(task);
});

test("later publication cannot rebind virtual Standard memberships", async () => {
  const { repos, id, configuration } = await setup();
  const task = await repos.tasks.create({
    projectEntityId: id,
    title: "Virtual",
    status: "in_review",
  });
  const initial = input(configuration);
  initial.catalog.lifecycles[0]!.name = "Renamed";
  const published = await repos.projects.publishTaskConfiguration(id, initial);
  const rebound = input(published);
  const lifecycleId = crypto.randomUUID();
  const stateId = crypto.randomUUID();
  rebound.catalog.lifecycles.push({
    id: lifecycleId,
    name: "Replacement",
    initialStateId: stateId,
    states: [{ id: stateId, name: "Review", category: "in_review" }],
  });
  rebound.catalog.variants[0]!.lifecycleId = lifecycleId;
  expect(await rejection(repos.projects.publishTaskConfiguration(id, rebound))).toBeInstanceOf(
    ValidationError,
  );
  expect(await f.db.select().from(objectVariantRecords)).toHaveLength(0);
  expect(await repos.projects.taskConfiguration(id)).toEqual(published);
  expect(await repos.tasks.update(task.entityId, { title: "Still editable" })).toMatchObject({
    title: "Still editable",
    status: "in_review",
  });
});

test("optional fields preserve existing tasks and unrestricted reopening after publication", async () => {
  const { repos, id, configuration } = await setup();
  const completed = await repos.tasks.create({
    projectEntityId: id,
    title: "Done",
    status: "completed",
  });
  const canceled = await repos.tasks.create({
    projectEntityId: id,
    title: "Canceled",
    status: "canceled",
  });
  const update = input(configuration);
  const fieldId = crypto.randomUUID();
  update.fields.push({ id: fieldId, name: "Estimate", type: "number" });
  update.catalog.variants[0]!.fields.push({ fieldId, defaultValue: 5 });
  const published = await repos.projects.publishTaskConfiguration(id, update);
  expect(published.fields).toEqual(update.fields);
  expect(await f.db.select().from(objectVariantRecords)).toHaveLength(0);
  for (const task of [completed, canceled]) {
    expect(await repos.tasks.get(task.entityId)).toMatchObject(task);
    expect(await repos.tasks.update(task.entityId, { status: "in_progress" })).toMatchObject({
      status: "in_progress",
    });
    expect(await repos.tasks.update(task.entityId, { status: "completed" })).toMatchObject({
      status: "completed",
    });
    expect(await repos.tasks.update(task.entityId, { status: "not_started" })).toMatchObject({
      status: "not_started",
    });
  }
  for (const task of [completed, canceled])
    expect(await taskField(task.entityId, fieldId)).toEqual({ value: null, version: 0 });
  const created = await repos.tasks.create({ projectEntityId: id, title: "New default" });
  expect(await taskField(created.entityId, fieldId)).toEqual({ value: 5, version: 1 });
});

test("an unused Standard variant can be rebound without blocking workflow setup", async () => {
  const { repos, id, configuration } = await setup();
  const update = input(configuration);
  const lifecycleId = crypto.randomUUID();
  const stateId = crypto.randomUUID();
  update.catalog.lifecycles.push({
    id: lifecycleId,
    name: "Review",
    initialStateId: stateId,
    states: [{ id: stateId, name: "Review", category: "in_review" }],
  });
  update.catalog.variants[0]!.lifecycleId = lifecycleId;
  await repos.projects.publishTaskConfiguration(id, update);
  const task = await repos.tasks.create({ projectEntityId: id, title: "Custom initial state" });
  expect(task.status).toBe("in_review");
});
