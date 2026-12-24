import { columnDefinition } from "@substrate/contracts/objects/fields";
import type { VariantCatalog } from "@substrate/contracts/objects/variants";
import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import {
  objectExtensionFields,
  objectExtensionValues,
} from "../../../core/objects/extensions/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { readProjectTaskConfiguration } from "../../projects/task-configuration";
import { provisionExtensionFields } from "../extensions/catalog";
import {
  extensionBacklinks,
  patchObjectExtensions,
  readObjectExtensions,
} from "../extensions/repository";
import { changeObjectFieldAvailability } from "../field-availability";
import {
  planAgentObjectConfiguration,
  publishAgentObjectConfiguration,
  readAgentObjectConfiguration,
} from "./agent-configuration";
import { publishVariantCatalog, readVariantCatalog } from "./catalog";
import { objectVariantRecords } from "./schema";
import { expect, test } from "bun:test";

const f = setupDatabase();
const context = (actorEntityId: string) =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId });

function configuration(current: ProjectTaskConfiguration) {
  const {
    canEdit: _canEdit,
    lookupTargets: _lookupTargets,
    extensionSchemaVersion: _schema,
    catalogRevision: _catalog,
    revision,
    ...input
  } = structuredClone(current);
  return { ...input, expectedRevision: revision };
}

async function setup() {
  const project = await f.forActor(f.alice).projects.create({ name: "Agent configuration" });
  const agent = await ownedAgent(f);
  const ctx = context(agent.actorId);
  const current = await readProjectTaskConfiguration(ctx, project.entityId);
  return { ctx, scope: { objectKey: "task" as const, scopeId: project.entityId }, current };
}

test("an owner agent can append private project fields without rewriting task data", async () => {
  const { ctx, scope, current } = await setup();
  const task = await f.forActor(f.alice).tasks.create({
    projectEntityId: scope.scopeId,
    title: "Existing task",
  });
  const input = configuration(current);
  const fieldId = crypto.randomUUID();
  input.fields.push({ id: fieldId, name: "Estimate", type: "number" });
  input.catalog.variants[0]!.fields.push({ fieldId });
  input.layouts[0]!.sections[0]!.items.push(fieldId);
  expect(current.canEdit).toBe(true);
  expect(await planAgentObjectConfiguration(ctx, { ...scope, configuration: input })).toMatchObject(
    { destructive: false, revision: 0 },
  );
  await publishAgentObjectConfiguration(ctx, { ...scope, configuration: input }, false);
  expect(await readAgentObjectConfiguration(ctx, scope)).toMatchObject({
    fields: input.fields,
    revision: 2,
    canEdit: true,
  });
  expect(await f.db.select().from(objectVariantRecords)).toHaveLength(0);
  expect(await f.db.select().from(objectExtensionValues)).toHaveLength(0);
  expect(await f.forActor(f.alice).tasks.get(task.entityId)).toMatchObject(task);
});

test("agent preflight and approved publication reject omitted field definitions", async () => {
  const { ctx, scope, current } = await setup();
  const input = configuration(current);
  const fieldId = crypto.randomUUID();
  input.fields.push({ id: fieldId, name: "Country", type: "text" });
  input.catalog.variants[0]!.fields.push({ fieldId });
  await publishAgentObjectConfiguration(ctx, { ...scope, configuration: input }, false);
  const saved = await readAgentObjectConfiguration(ctx, scope);
  const proposed = { ...scope, configuration: { ...configuration(saved), fields: [] } };
  expect(await rejection(planAgentObjectConfiguration(ctx, proposed))).toBeInstanceOf(
    ValidationError,
  );
  expect(await rejection(publishAgentObjectConfiguration(ctx, proposed, true))).toBeInstanceOf(
    ValidationError,
  );
  expect(await readAgentObjectConfiguration(ctx, scope)).toEqual(saved);
});

test("agent layout edits preserve implicit native placements and reject retired due dates", async () => {
  const { ctx, scope } = await setup();
  const field = { objectKey: "task", fieldId: "dueDate" } as const;
  await changeObjectFieldAvailability(context(f.alice), {
    ...field,
    action: "retire",
    expectedSchemaVersion: 0,
  });
  const current = await readAgentObjectConfiguration(ctx, scope);
  const edit = configuration(current);
  const section = edit.layouts[0]!.sections[0]!;
  expect(section.items).not.toContain("dueDate");
  section.items.push("dueDate");
  expect(
    await rejection(planAgentObjectConfiguration(ctx, { ...scope, configuration: edit })),
  ).toBeInstanceOf(ValidationError);
  section.items.pop();
  section.name = "Details";
  await publishAgentObjectConfiguration(ctx, { ...scope, configuration: edit });
  await changeObjectFieldAvailability(context(f.alice), {
    ...field,
    action: "restore",
    expectedSchemaVersion: 1,
  });
  const restored = await readAgentObjectConfiguration(ctx, scope);
  expect(restored.layouts[0]!.sections[0]).toMatchObject({ name: "Details" });
  expect(restored.layouts[0]!.sections[0]!.items.slice(0, 3)).toEqual([
    "status",
    "assignee",
    "dueDate",
  ]);
});

test("agent and human edits retain retired memberships, defaults, placements and existing cells", async () => {
  const { ctx, scope, current } = await setup();
  const admin = context(f.alice);
  const repos = f.forActor(f.alice);
  const projectEntityId = scope.scopeId;
  const fieldId = crypto.randomUUID();
  const link = crypto.randomUUID();
  const lookup = crypto.randomUUID();
  await provisionExtensionFields(admin, {
    objectKey: "task",
    owner: `project-task:${projectEntityId}`,
    expectedSchemaVersion: 0,
    fields: [
      columnDefinition.parse({ id: fieldId, name: "Estimate", type: "number" }),
      columnDefinition.parse({
        id: link,
        name: "Related",
        type: "record",
        types: ["project"],
        multiple: false,
      }),
      columnDefinition.parse({
        id: lookup,
        name: "Related project",
        type: "lookup",
        referenceFieldId: link,
        targetFieldId: "name",
      }),
    ],
  });
  const memberships = [{ fieldId, defaultValue: 5 }, { fieldId: link }, { fieldId: lookup }];
  current.catalog.variants[0]!.fields = memberships;
  await publishVariantCatalog(admin, scope, 0, current.catalog);
  const original = configuration(await readAgentObjectConfiguration(ctx, scope));
  const section = original.layouts[0]!.sections[0]!;
  section.items = ["status", fieldId, lookup, "priority"];
  section.placements = { [fieldId]: { x: 0, y: 2, w: 6, h: 1 } };
  const saved = await repos.projects.publishTaskConfiguration(projectEntityId, original);
  const task = await repos.tasks.create({ projectEntityId, title: "Existing" });
  const record = { objectKey: "task", entityId: task.entityId } as const;
  await patchObjectExtensions(admin, {
    ...record,
    expectedSchemaVersion: 1,
    expectedVersion: 1,
    set: { [fieldId]: 8, [link]: [projectEntityId] },
  });
  const change = (id: string, action: "retire" | "restore", expectedSchemaVersion: number) =>
    changeObjectFieldAvailability(admin, {
      objectKey: "task",
      projectEntityId,
      fieldId: id,
      action,
      expectedSchemaVersion,
    });
  await change(fieldId, "retire", 1);
  await change(link, "retire", 2);
  const hidden = await readAgentObjectConfiguration(ctx, scope);
  expect((await readVariantCatalog(admin, scope))!.catalog.variants[0]!.fields).toEqual([]);
  expect(hidden.fields).toEqual([]);
  expect(hidden.catalog.variants[0]!.fields).toEqual([]);
  expect(hidden.layouts[0]!.sections[0]!.items).toEqual(["status", "priority"]);
  expect(hidden.layouts[0]!.sections[0]!.placements?.[fieldId]).toBeUndefined();
  expect(await extensionBacklinks(admin, projectEntityId)).toEqual([]);
  const stale = { ...scope, configuration: configuration(saved) };
  expect(await rejection(planAgentObjectConfiguration(ctx, stale))).toBeInstanceOf(ConflictError);
  expect(await rejection(publishAgentObjectConfiguration(ctx, stale, true))).toBeInstanceOf(
    ConflictError,
  );
  expect(
    await rejection(publishVariantCatalog(admin, scope, saved.catalogRevision, saved.catalog)),
  ).toBeInstanceOf(ConflictError);
  const invalid = configuration(hidden);
  invalid.catalog.variants[0]!.fields.push({ fieldId: link });
  expect(
    await rejection(planAgentObjectConfiguration(ctx, { ...scope, configuration: invalid })),
  ).toBeInstanceOf(ValidationError);
  expect(
    await rejection(repos.projects.publishTaskConfiguration(projectEntityId, invalid)),
  ).toBeInstanceOf(ValidationError);
  const reused = configuration(hidden);
  reused.fields.push({ id: fieldId.toUpperCase(), name: "Reused", type: "number" });
  reused.catalog.variants[0]!.fields.push({ fieldId: fieldId.toUpperCase() });
  expect(
    await rejection(
      publishAgentObjectConfiguration(ctx, { ...scope, configuration: reused }, true),
    ),
  ).toBeInstanceOf(ValidationError);
  const required = configuration(hidden);
  required.catalog.lifecycles[0]!.states[0]!.requiredFieldIds = [fieldId];
  expect(
    await rejection(planAgentObjectConfiguration(ctx, { ...scope, configuration: required })),
  ).toBeInstanceOf(ValidationError);
  const update = configuration(hidden);
  const newId = crypto.randomUUID();
  update.fields.push({ id: newId, name: "Current", type: "text" });
  update.catalog.variants[0]!.fields.push({ fieldId: newId });
  update.layouts[0]!.name = "Revised";
  const request = { ...scope, configuration: update };
  expect((await planAgentObjectConfiguration(ctx, request)).destructive).toBe(false);
  const edited = await publishAgentObjectConfiguration(ctx, request);
  expect(edited.fields).toEqual(update.fields);
  const human = configuration(edited);
  human.catalog.variants[0]!.name = "Work";
  const alternate = {
    id: crypto.randomUUID(),
    name: "Alternate",
    sections: [{ ...section, items: ["status"], placements: {} }],
  };
  human.layouts.push(alternate);
  human.layoutByVariant[human.catalog.defaultVariantId!] = alternate.id;
  const latest = await repos.projects.publishTaskConfiguration(projectEntityId, human);
  const during = await repos.tasks.create({ projectEntityId, title: "During" });
  expect((await readObjectExtensions(admin, record)).values).toEqual({});
  await change(fieldId, "restore", latest.extensionSchemaVersion);
  await change(link, "restore", latest.extensionSchemaVersion + 1);
  expect(
    await rejection(
      publishAgentObjectConfiguration(
        ctx,
        { ...scope, configuration: configuration(latest) },
        true,
      ),
    ),
  ).toBeInstanceOf(ConflictError);
  const restored = await readAgentObjectConfiguration(ctx, scope);
  expect(restored.fields).toContainEqual(expect.objectContaining({ id: lookup, type: "lookup" }));
  expect(restored.layouts[0]!.sections[0]).toEqual(section);
  expect(restored.layouts[0]!.name).toBe("Revised");
  expect(restored.layoutByVariant).toEqual(human.layoutByVariant);
  expect(restored.layouts[1]).toEqual(alternate);
  expect((await readVariantCatalog(admin, scope))!.catalog.variants[0]).toMatchObject({
    name: "Work",
    fields: [...memberships, { fieldId: newId }],
  });
  const rename = configuration(restored);
  rename.fields.find((item) => item.id === newId)!.name = "Visible";
  const renamed = await repos.projects.publishTaskConfiguration(projectEntityId, rename);
  expect(renamed.fields).toContainEqual({ id: newId, name: "Visible", type: "text" });
  expect((await readObjectExtensions(admin, record)).values).toMatchObject({
    [fieldId]: 8,
    [link]: [{ entityId: projectEntityId }],
  });
  expect(await extensionBacklinks(admin, projectEntityId)).toContainEqual({
    ...record,
    fieldId: link,
  });
  expect(
    (await readObjectExtensions(admin, { ...record, entityId: during.entityId })).values,
  ).toEqual({});
  const after = await repos.tasks.create({ projectEntityId, title: "After" });
  expect(
    (await readObjectExtensions(admin, { ...record, entityId: after.entityId })).values,
  ).toEqual({ [fieldId]: 5 });
});

test("agents cannot use human-only publication or their owner's missing management rights", async () => {
  const { ctx, scope, current } = await setup();
  expect(await rejection(publishVariantCatalog(ctx, scope, 0, current.catalog))).toBeInstanceOf(
    AccessDeniedError,
  );
  const agent = await ownedAgent(f, "bob", "Bob configuration");
  const bob = context(agent.actorId);
  const input = { ...scope, configuration: configuration(current) };
  expect(await rejection(publishAgentObjectConfiguration(bob, input, true))).toBeInstanceOf(
    AccessDeniedError,
  );
  await f.forActor(f.alice).permissions.grant({
    entityId: scope.scopeId,
    actorEntityId: f.bob,
    level: "edit",
  });
  expect(await rejection(planAgentObjectConfiguration(bob, input))).toBeInstanceOf(
    AccessDeniedError,
  );
  await f.forActor(f.alice).permissions.grant({
    entityId: scope.scopeId,
    actorEntityId: f.bob,
    level: "owner",
  });
  const fieldId = crypto.randomUUID();
  input.configuration.fields.push({ id: fieldId, name: "Private", type: "text" });
  input.configuration.catalog.variants[0]!.fields.push({ fieldId });
  expect(await rejection(publishAgentObjectConfiguration(bob, input, false))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect((await readProjectTaskConfiguration(ctx, scope.scopeId)).revision).toBe(0);
});

test("retirement needs server approval and stale approvals cannot overwrite configuration", async () => {
  const { ctx, scope, current } = await setup();
  const input = configuration(current);
  input.catalog.variants.push({ id: crypto.randomUUID(), name: "Review", fields: [] });
  input.layoutByVariant[input.catalog.variants[1]!.id] = input.layouts[0]!.id;
  await publishAgentObjectConfiguration(ctx, { ...scope, configuration: input }, false);
  const next = configuration(await readProjectTaskConfiguration(ctx, scope.scopeId));
  next.catalog.variants[1]!.retired = true;
  const proposed = { ...scope, configuration: next };
  expect(await planAgentObjectConfiguration(ctx, proposed)).toMatchObject({ destructive: true });
  expect(await rejection(publishAgentObjectConfiguration(ctx, proposed, false))).toBeInstanceOf(
    AccessDeniedError,
  );
  await publishAgentObjectConfiguration(ctx, proposed, true);
  expect(
    (await readProjectTaskConfiguration(ctx, scope.scopeId)).catalog.variants[1]!.retired,
  ).toBe(true);
  expect(await rejection(publishAgentObjectConfiguration(ctx, proposed, true))).toBeInstanceOf(
    ConflictError,
  );
});

test("approval never permits category rebinding or requirement migrations", async () => {
  const { ctx, scope, current } = await setup();
  const input = configuration(current);
  input.catalog.lifecycles[0]!.states[0]!.category = "in_progress";
  expect(
    await rejection(publishAgentObjectConfiguration(ctx, { ...scope, configuration: input }, true)),
  ).toBeInstanceOf(ValidationError);
  expect(
    await rejection(planAgentObjectConfiguration(ctx, { ...scope, configuration: input })),
  ).toBeInstanceOf(ValidationError);
  expect((await readProjectTaskConfiguration(ctx, scope.scopeId)).revision).toBe(0);
  const terminal = configuration(current);
  terminal.catalog.lifecycles[0]!.states[0]!.terminal = true;
  expect(
    await rejection(planAgentObjectConfiguration(ctx, { ...scope, configuration: terminal })),
  ).toBeInstanceOf(ValidationError);
  expect(
    await rejection(
      publishAgentObjectConfiguration(ctx, { ...scope, configuration: terminal }, true),
    ),
  ).toBeInstanceOf(ValidationError);
  const restricted = configuration(current);
  restricted.catalog.lifecycles[0]!.transitions = [];
  expect(
    await rejection(planAgentObjectConfiguration(ctx, { ...scope, configuration: restricted })),
  ).toBeInstanceOf(ValidationError);
  expect(
    await rejection(
      publishAgentObjectConfiguration(ctx, { ...scope, configuration: restricted }, true),
    ),
  ).toBeInstanceOf(ValidationError);
  expect((await readProjectTaskConfiguration(ctx, scope.scopeId)).revision).toBe(0);
});

test("display edits and equivalent workflow ordering need no approval", async () => {
  const { ctx, scope, current } = await setup();
  const input = configuration(current);
  const first = crypto.randomUUID();
  const second = crypto.randomUUID();
  input.fields.push(
    { id: first, name: "First", type: "text" },
    { id: second, name: "Second", type: "text" },
  );
  const workflow: VariantCatalog["lifecycles"][number] = {
    id: crypto.randomUUID(),
    name: "Review",
    initialStateId: crypto.randomUUID(),
    states: [
      { id: crypto.randomUUID(), name: "Review", category: "in_review" },
      { id: crypto.randomUUID(), name: "Done", category: "completed" },
    ],
    transitions: [],
  };
  workflow.initialStateId = workflow.states[0]!.id;
  workflow.transitions!.push(
    { from: workflow.states[0]!.id, to: workflow.states[1]!.id, requiredFieldIds: [first, second] },
    { from: workflow.states[1]!.id, to: workflow.states[0]!.id },
  );
  const variantId = crypto.randomUUID();
  input.catalog.lifecycles.push(workflow);
  input.catalog.variants.push({
    id: variantId,
    name: "Review",
    lifecycleId: workflow.id,
    fields: [{ fieldId: first }, { fieldId: second }],
  });
  input.layoutByVariant[variantId] = input.layouts[0]!.id;
  await publishAgentObjectConfiguration(ctx, { ...scope, configuration: input }, false);
  const next = configuration(await readProjectTaskConfiguration(ctx, scope.scopeId));
  for (const variant of next.catalog.variants) {
    variant.name += " renamed";
    variant.icon = "star";
    variant.color = "blue";
    variant.fields.reverse();
  }
  next.catalog.variants.reverse();
  next.catalog.lifecycles.reverse();
  for (const lifecycle of next.catalog.lifecycles) {
    lifecycle.name += " renamed";
    lifecycle.states.reverse();
    lifecycle.transitions?.reverse();
    for (const transition of lifecycle.transitions ?? []) transition.requiredFieldIds?.reverse();
    for (const state of lifecycle.states) {
      state.name += " renamed";
      state.color = "green";
    }
  }
  const reader = RepositoryContext.forRead(ctx.db, ctx.scope);
  expect(
    await planAgentObjectConfiguration(reader, { ...scope, configuration: next }),
  ).toMatchObject({ destructive: false });
  await publishAgentObjectConfiguration(ctx, { ...scope, configuration: next }, false);
  expect((await readProjectTaskConfiguration(ctx, scope.scopeId)).catalog).toEqual(next.catalog);
});

test("adding workflow edges or making transitions unrestricted is safe", async () => {
  const { ctx, scope, current } = await setup();
  const input = configuration(current);
  const workflowId = crypto.randomUUID();
  const a = crypto.randomUUID();
  const b = crypto.randomUUID();
  const c = crypto.randomUUID();
  input.catalog.lifecycles.push({
    id: workflowId,
    name: "Review",
    initialStateId: a,
    states: [
      { id: a, name: "New", category: "not_started" },
      { id: b, name: "Review", category: "in_review" },
      { id: c, name: "Done", category: "completed" },
    ],
    transitions: [{ from: a, to: b }],
  });
  const variantId = crypto.randomUUID();
  input.catalog.variants.push({
    id: variantId,
    name: "Review",
    fields: [],
    lifecycleId: workflowId,
  });
  input.layoutByVariant[variantId] = input.layouts[0]!.id;
  await publishAgentObjectConfiguration(ctx, { ...scope, configuration: input }, false);
  const next = configuration(await readProjectTaskConfiguration(ctx, scope.scopeId));
  next.catalog.lifecycles
    .find((item) => item.id === workflowId)!
    .transitions!.push({ from: b, to: c });
  expect(await planAgentObjectConfiguration(ctx, { ...scope, configuration: next })).toMatchObject({
    destructive: false,
  });
  await publishAgentObjectConfiguration(ctx, { ...scope, configuration: next }, false);
  const unrestricted = configuration(await readProjectTaskConfiguration(ctx, scope.scopeId));
  delete unrestricted.catalog.lifecycles.find((item) => item.id === workflowId)!.transitions;
  expect(
    await planAgentObjectConfiguration(ctx, { ...scope, configuration: unrestricted }),
  ).toMatchObject({ destructive: false });
  await publishAgentObjectConfiguration(ctx, { ...scope, configuration: unrestricted }, false);
});

test("preflight validates prospective task fields without writing and rejects impossible migrations", async () => {
  const { ctx, scope, current } = await setup();
  const input = configuration(current);
  const fieldId = crypto.randomUUID();
  input.fields.push({ id: fieldId, name: "Estimate", type: "number" });
  input.catalog.variants[0]!.fields.push({ fieldId, defaultValue: "invalid number" });
  const reader = RepositoryContext.forRead(ctx.db, ctx.scope);
  expect(
    await rejection(planAgentObjectConfiguration(reader, { ...scope, configuration: input })),
  ).toBeInstanceOf(ValidationError);
  input.catalog.variants[0]!.fields[0]!.defaultValue = 1;
  expect(
    await planAgentObjectConfiguration(reader, { ...scope, configuration: input }),
  ).toMatchObject({ destructive: false, revision: 0 });
  expect((await readProjectTaskConfiguration(ctx, scope.scopeId)).revision).toBe(0);
  expect((await readProjectTaskConfiguration(ctx, scope.scopeId)).fields).toEqual([]);
  expect(await f.db.select().from(objectExtensionFields)).toHaveLength(0);
  const removed = configuration(current);
  removed.catalog.lifecycles[0]!.states.pop();
  expect(
    await rejection(planAgentObjectConfiguration(reader, { ...scope, configuration: removed })),
  ).toBeInstanceOf(ValidationError);
});
