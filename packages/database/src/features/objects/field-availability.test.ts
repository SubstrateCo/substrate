import { columnDefinition } from "@substrate/contracts/objects/fields";
import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { commit } from "../../core/effects";
import { activeExtensionSchema } from "../../core/objects/extensions/definition";
import { objectExtensionReferences } from "../../core/objects/extensions/schema";
import { realtimeOutbox } from "../../core/outbox/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { ownedAgent } from "../../testing/agent-work/agents";
import { subscriptionFixture } from "../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../testing/database/database";
import { receivesChange } from "../../testing/realtime";
import { recordFixtures } from "../../testing/records";
import { rejection } from "../../testing/rejection";
import { bindObjectFields } from "../agent-work/subscriptions/object-bindings";
import { recordMetadata } from "../mcp/records/metadata";
import { taskConfiguration } from "../tasks/configuration";
import { objectsRepository } from "./discovery";
import { provisionExtensionFields, readExtensionSchema } from "./extensions/catalog";
import {
  extensionBacklinks,
  patchObjectExtensions,
  queryObjectExtensions,
  readObjectExtensions,
  readScalarObjectExtensions,
} from "./extensions/repository";
import { changeObjectFieldAvailability } from "./field-availability";
import { publishVariantCatalog } from "./variants/catalog";
import { expect, test } from "bun:test";

const f = setupDatabase();
const ctx = (actorEntityId = f.alice, organizationId = f.orgA) =>
  new RepositoryContext(f.db, { organizationId, actorEntityId });
const retire = { action: "retire", expectedSchemaVersion: 0 } as const;

test("field availability commits one workspace hint and audit per change and discards rolled back effects", async () => {
  const input = { ...retire, objectKey: "task", fieldId: "priority" } as const;
  const scope = ctx().scope;
  const rolledBack = await commit(f.db, async (db) => {
    const failure = new Error("abort");
    const write = db.transaction(async (tx) => {
      await changeObjectFieldAvailability(new RepositoryContext(tx, scope), input);
      throw failure;
    });
    expect(await rejection(write)).toBe(failure);
  });
  expect(rolledBack.hints).toEqual([]);
  expect(rolledBack.schemaAudits).toBeUndefined();
  expect(await f.db.select().from(realtimeOutbox)).toEqual([]);
  for (const [expectedSchemaVersion, action] of [
    [0, "retire"],
    [1, "restore"],
  ] as const) {
    const saved = await commit(f.db, (db) =>
      changeObjectFieldAvailability(new RepositoryContext(db, scope), {
        ...input,
        action,
        expectedSchemaVersion,
      }),
    );
    const hint = {
      domain: "records",
      audience: ["organization", f.orgA],
      availabilityObject: "task",
    } as const;
    expect(saved.hints).toEqual([hint]);
    expect(saved.outbox?.changes).toEqual([{ ...hint, id: expect.any(String) }]);
    expect(saved.schemaAudits).toEqual([
      { ...scope, action, objectKey: "task", revision: expectedSchemaVersion + 1 },
    ]);
  }
});

test("field availability sends private changes only to project readers", async () => {
  await f.verifyEmails();
  const projectEntityId = (await f.forActor(f.alice).projects.create({ name: "Private" })).entityId;
  const fieldId = crypto.randomUUID();
  await provisionExtensionFields(ctx(), {
    objectKey: "task",
    owner: `project-task:${projectEntityId}`,
    expectedSchemaVersion: 0,
    fields: [columnDefinition.parse({ id: fieldId, type: "text", name: "Private" })],
  });
  const saved = await commit(f.db, (db) =>
    changeObjectFieldAvailability(new RepositoryContext(db, ctx().scope), {
      ...retire,
      objectKey: "task",
      projectEntityId,
      fieldId,
      expectedSchemaVersion: 1,
    }),
  );
  expect(saved.hints).toEqual([
    {
      domain: "records",
      availabilityObject: "task",
      projectId: projectEntityId,
      audience: ["entity", f.orgA, projectEntityId],
    },
  ]);
  const receives = (userId: string) =>
    receivesChange(f.db, { userId, organizationId: f.orgA }, saved.hints[0]!.audience);
  expect(await receives("alice")).toBe(true);
  expect(await receives("bob")).toBe(false);
});

test("only primary fields define identity; workflow, structural and unsupported fields stay bound", async () => {
  for (const [objectKey, fieldId] of [
    ["task", "title"],
    ["project", "name"],
    ["company", "name"],
    ["contact", "displayName"],
    ["task", "status"],
    ["task", "assigneeActorEntityId"],
    ["task", "projectEntityId"],
    ["task", "parentTaskEntityId"],
    ["project", "archivedByActorEntityId"],
    ["contact_interaction", "occurredAt"],
    ["contact_interaction", "summary"],
  ] as const) {
    const definition = await objectsRepository(ctx()).get({ kind: "builtin", key: objectKey });
    expect(definition.fields.find((field) => field.id === fieldId)?.requiredForIdentity).toBe(
      definition.primaryFieldId === fieldId,
    );
    expect(
      await rejection(changeObjectFieldAvailability(ctx(), { ...retire, objectKey, fieldId })),
    ).toBeInstanceOf(ValidationError);
  }
});

test("supported optional fields leave discovery until restored", async () => {
  for (const [objectKey, fieldId] of [
    ["task", "priority"],
    ["project", "description"],
    ["contact", "notes"],
    ["company", "website"],
  ] as const) {
    const input = { ...retire, objectKey, fieldId };
    const fields = async () =>
      (await objectsRepository(ctx()).get({ kind: "builtin", key: objectKey })).fields.map(
        (field) => field.id,
      );
    await changeObjectFieldAvailability(ctx(), input);
    expect(await fields()).not.toContain(fieldId);
    expect((await readExtensionSchema(ctx(), objectKey)).retiredFieldIds).toEqual([fieldId]);
    expect(await rejection(changeObjectFieldAvailability(ctx(), input))).toBeInstanceOf(
      ConflictError,
    );
    expect((await readExtensionSchema(ctx(f.outsider, f.orgB), objectKey)).revision).toBe(0);
    const restored = await changeObjectFieldAvailability(ctx(), {
      ...input,
      action: "restore",
      expectedSchemaVersion: 1,
    });
    expect(restored.schemaVersion).toBe(2);
    expect(await fields()).toContain(fieldId);
    expect((await readExtensionSchema(ctx(), objectKey)).retiredFieldIds).toEqual([]);
  }
});

test("unknown IDs, non-admins and other projects cannot change availability", async () => {
  const input = { ...retire, objectKey: "task" } as const;
  expect(
    await rejection(changeObjectFieldAvailability(ctx(f.bob), { ...input, fieldId: "priority" })),
  ).toBeInstanceOf(AccessDeniedError);
  const agent = await ownedAgent(f);
  expect(
    await rejection(
      changeObjectFieldAvailability(ctx(agent.actorId), { ...input, fieldId: "priority" }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(changeObjectFieldAvailability(ctx(), { ...input, fieldId: "toString" })),
  ).toBeInstanceOf(ValidationError);
  const project = await f.forActor(f.bob).projects.create({ name: "Private" });
  const fieldId = crypto.randomUUID();
  await provisionExtensionFields(ctx(), {
    objectKey: "task",
    owner: `project-task:${project.entityId}`,
    expectedSchemaVersion: 0,
    fields: [columnDefinition.parse({ id: fieldId, type: "text", name: "Title" })],
  });
  const change = { ...input, fieldId, expectedSchemaVersion: 1 };
  expect(await rejection(changeObjectFieldAvailability(ctx(), change))).toBeInstanceOf(
    ValidationError,
  );
  expect(
    await rejection(
      changeObjectFieldAvailability(ctx(), {
        ...change,
        projectEntityId: project.entityId,
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect((await readExtensionSchema(ctx(), "task")).revision).toBe(1);
});

test("concurrent changes at the same revision cannot overwrite retired IDs", async () => {
  const input = { ...retire, objectKey: "task" } as const;
  await changeObjectFieldAvailability(ctx(), { ...input, fieldId: "priority" });
  const results = await Promise.allSettled(
    ["description", "dueDate"].map((fieldId) =>
      changeObjectFieldAvailability(ctx(), { ...input, fieldId, expectedSchemaVersion: 1 }),
    ),
  );
  const winner = results.find((result) => result.status === "fulfilled");
  expect(results.find((result) => result.status === "rejected")?.reason).toBeInstanceOf(
    ConflictError,
  );
  expect(await readExtensionSchema(ctx(), "task")).toMatchObject({
    revision: 2,
    retiredFieldIds: ["priority", winner?.value.fieldId],
  });
});

test("retirement keeps extension IDs, scalar values and references through owner refresh", async () => {
  await f.verifyEmails();
  const task = await recordFixtures.task(ctx());
  const project = await recordFixtures.project(ctx());
  const text = columnDefinition.parse({ id: crypto.randomUUID(), name: "Title", type: "text" });
  const link = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Project",
    type: "record",
    types: ["project"],
    multiple: false,
  });
  const owner = { objectKey: "task", owner: "workspace" } as const;
  await provisionExtensionFields(ctx(), {
    ...owner,
    expectedSchemaVersion: 0,
    fields: [text, link],
  });
  await patchObjectExtensions(ctx(), {
    objectKey: "task",
    entityId: task.entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: { [text.id]: "Original", [link.id]: [project.entityId] },
  });
  const change = {
    ...retire,
    objectKey: "task",
    fieldId: link.id,
    expectedSchemaVersion: 1,
  } as const;
  await changeObjectFieldAvailability(ctx(), change);
  const record = { objectKey: "task", entityId: task.entityId } as const;
  expect((await readObjectExtensions(ctx(), record)).values).toEqual({ [text.id]: "Original" });
  expect(await extensionBacklinks(ctx(), project.entityId)).toEqual([]);
  const relations = async (id: string) =>
    (await f.context().related(id)).structure!.items.map((item) => item.relation);
  expect(await relations(task.entityId)).not.toContain("extension_reference");
  expect(await relations(project.entityId)).not.toContain("referenced_by_extension");
  const refresh = { ...owner, expectedSchemaVersion: 2 };
  expect(
    await rejection(provisionExtensionFields(ctx(), { ...refresh, fields: [text, link] })),
  ).toBeInstanceOf(ConflictError);
  const schema = await provisionExtensionFields(ctx(), { ...refresh, fields: [text] });
  expect(activeExtensionSchema(schema).fields.map((field) => field.definition.id)).toEqual([
    text.id,
  ]);
  expect(await f.db.select().from(objectExtensionReferences)).toMatchObject([
    { fieldId: link.id, referencedEntityId: project.entityId },
  ]);
  await changeObjectFieldAvailability(ctx(), {
    ...change,
    fieldId: text.id,
    expectedSchemaVersion: 3,
  });
  expect((await readObjectExtensions(ctx(), record)).values).toEqual({});
  expect(
    await rejection(
      patchObjectExtensions(ctx(), {
        ...record,
        expectedSchemaVersion: 4,
        expectedVersion: 1,
        clear: [link.id],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  await changeObjectFieldAvailability(ctx(), {
    ...change,
    action: "restore",
    expectedSchemaVersion: 4,
  });
  const restored = activeExtensionSchema(await readExtensionSchema(ctx(), "task"));
  expect(restored.fields.map((field) => field.definition.id)).toEqual([link.id]);
  await changeObjectFieldAvailability(ctx(), {
    ...change,
    action: "restore",
    fieldId: text.id,
    expectedSchemaVersion: 5,
  });
  const restoredTask = await readObjectExtensions(ctx(), {
    objectKey: "task",
    entityId: task.entityId,
  });
  expect(restoredTask.values[text.id]).toBe("Original");
  expect(restoredTask.values[link.id]).toMatchObject([{ entityId: project.entityId }]);
  expect(await relations(task.entityId)).toContain("extension_reference");
  expect(await relations(project.entityId)).toContain("referenced_by_extension");
});

test.each(["task", "project", "contact", "company", "contact_interaction"] as const)(
  "%s retired cells cannot be queried or edited and survive unrelated updates",
  async (objectKey) => {
    const { entityId } = await recordFixtures[objectKey](ctx());
    const record = { objectKey, entityId };
    const [hidden, visible] = [crypto.randomUUID(), crypto.randomUUID()] as const;
    await provisionExtensionFields(ctx(), {
      objectKey,
      owner: "workspace",
      expectedSchemaVersion: 0,
      fields: [hidden, visible].map((id) => columnDefinition.parse({ id, name: id, type: "text" })),
    });
    await patchObjectExtensions(ctx(), {
      ...record,
      expectedSchemaVersion: 1,
      expectedVersion: 0,
      set: { [hidden]: "Original" },
    });
    await changeObjectFieldAvailability(ctx(), {
      ...retire,
      objectKey,
      fieldId: hidden,
      expectedSchemaVersion: 1,
    });
    const schema = await readExtensionSchema(ctx(), objectKey);
    expect((await readScalarObjectExtensions(ctx(), schema, entityId)).values).toEqual({});
    const options = { objectKey, expectedSchemaVersion: schema.revision };
    for (const query of [
      { fieldIds: [hidden] },
      { filters: [{ fieldId: hidden, operator: "eq" as const, value: "Original" }] },
      { sort: { fieldId: hidden, direction: "asc" as const } },
    ]) {
      expect(
        await rejection(queryObjectExtensions(ctx(), { ...options, ...query })),
      ).toBeInstanceOf(ValidationError);
    }
    const patch = { ...options, entityId, expectedVersion: 1 };
    for (const write of [{ set: { [hidden]: "Lost" } }, { clear: [hidden] }])
      expect(await rejection(patchObjectExtensions(ctx(), { ...patch, ...write }))).toBeInstanceOf(
        ValidationError,
      );
    expect(
      (await patchObjectExtensions(ctx(), { ...patch, set: { [visible]: "Saved" } })).values,
    ).toEqual({ [visible]: "Saved" });
    await changeObjectFieldAvailability(ctx(), { ...options, fieldId: hidden, action: "restore" });
    expect((await readObjectExtensions(ctx(), record)).values).toEqual({
      [hidden]: "Original",
      [visible]: "Saved",
    });
  },
);

test("a required workflow field blocks retirement and rolls back the schema revision", async () => {
  const project = await recordFixtures.project(ctx());
  const scope = { objectKey: "task", scopeId: project.entityId } as const;
  const fieldId = crypto.randomUUID();
  await provisionExtensionFields(ctx(), {
    objectKey: "task",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields: [columnDefinition.parse({ id: fieldId, name: "Reason", type: "text" })],
  });
  const { catalog } = standardTaskConfiguration(project.entityId);
  catalog.variants[0]!.fields.push({ fieldId });
  catalog.lifecycles[0]!.states[1]!.requiredFieldIds = [fieldId];
  await publishVariantCatalog(ctx(), scope, 0, catalog);
  expect(
    await rejection(
      changeObjectFieldAvailability(ctx(), {
        ...retire,
        objectKey: "task",
        fieldId,
        expectedSchemaVersion: 1,
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect(await readExtensionSchema(ctx(), "task")).toMatchObject({
    revision: 1,
    retiredFieldIds: [],
  });
});

test("retired optional defaults stay out of task writes, record metadata and task lists", async () => {
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Release" });
  const projectEntityId = project.entityId;
  const fieldId = crypto.randomUUID();
  await provisionExtensionFields(ctx(), {
    objectKey: "task",
    owner: `project-task:${projectEntityId}`,
    expectedSchemaVersion: 0,
    fields: [columnDefinition.parse({ id: fieldId, name: "Priority", type: "text" })],
  });
  const { catalog } = standardTaskConfiguration(projectEntityId);
  catalog.variants[0]!.fields.push({ fieldId, defaultValue: "Default" });
  await publishVariantCatalog(ctx(), { objectKey: "task", scopeId: projectEntityId }, 0, catalog);
  const change = {
    ...retire,
    objectKey: "task",
    fieldId,
    projectEntityId,
    expectedSchemaVersion: 1,
  } as const;
  await changeObjectFieldAvailability(ctx(), change);
  const task = await repos.tasks.create({ projectEntityId, title: "Release" });
  const configured = await taskConfiguration(ctx(), task);
  expect(configured.variants.catalog.variants[0]!.fields).toEqual([]);
  expect(configured.extensions.values).toEqual({});
  const metadata = await recordMetadata(
    ctx(),
    (await ctx().requireAccess(task.entityId, "view")).entity,
  );
  expect(metadata.variants?.catalog.variants[0]!.fields).toEqual([]);
  expect(metadata.project?.taskExtensions.fields).toEqual([]);
  expect(metadata.extensions?.values).toEqual({});
  expect(
    await rejection(
      repos.tasks.update(task.entityId, {
        variantExtensions: {
          expectedSchemaVersion: 2,
          expectedVersion: 0,
          set: { [fieldId]: "Hidden" },
        },
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  await changeObjectFieldAvailability(ctx(), {
    ...change,
    action: "restore",
    expectedSchemaVersion: 2,
  });
  expect(
    (await readObjectExtensions(ctx(), { objectKey: "task", entityId: task.entityId })).values,
  ).toEqual({});
  const next = await repos.tasks.create({ projectEntityId, title: "Next release" });
  expect((await taskConfiguration(ctx(), next)).extensions.values).toEqual({
    [fieldId]: "Default",
  });
});

test("an active subscription blocks retirement of its watched field", async () => {
  const x = await subscriptionFixture(f);
  const subscription = await x.subscribe({
    scope: "type",
    recordTypes: ["task"],
    groups: ["content"],
    instructions: "Review priority.",
  });
  await bindObjectFields(ctx(), subscription.id, {
    definitionId: "task",
    expectedRevision: 0,
    fields: [{ id: "priority", type: "select" }],
  });
  const schema = await readExtensionSchema(ctx(), "task");
  expect(
    await rejection(
      changeObjectFieldAvailability(ctx(), {
        ...retire,
        objectKey: "task",
        fieldId: "priority",
        expectedSchemaVersion: schema.revision,
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect((await readExtensionSchema(ctx(), "task")).retiredFieldIds).toEqual([]);
});
