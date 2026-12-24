import { columnDefinition } from "@substrate/contracts/objects/fields";
import type { VariantCatalog } from "@substrate/contracts/objects/variants";
import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { entityActivity } from "../../schema";
import { subscriptionFixture } from "../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { agentActions } from "../agent-work/actions";
import { bindObjectFields } from "../agent-work/subscriptions/object-bindings";
import { agentWrites } from "../mcp/projects/writes";
import { provisionExtensionFields } from "../objects/extensions/catalog";
import { readObjectExtensions } from "../objects/extensions/repository";
import { publishVariantCatalog } from "../objects/variants/catalog";
import { objectVariantRecords } from "../objects/variants/schema";
import { updateTask } from "./commands";
import { nativeTaskStatus, taskConfiguration } from "./configuration";
import { queryTaskDetail, queryTaskSummaries } from "./queries/queries";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const context = (actorEntityId = f.alice) =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId, userId: "alice" });

test("native variants reject unknown IDs while retaining conflicts for stale Standard writes", () => {
  const projectId = crypto.randomUUID();
  const standard = standardTaskConfiguration(projectId).catalog.defaultVariantId!;
  expect(() =>
    nativeTaskStatus(projectId, "not_started", {
      variantId: crypto.randomUUID(),
      expectedRevision: 1,
      expectedVersion: 0,
    }),
  ).toThrow(ValidationError);
  for (const version of [
    { expectedRevision: 1, expectedVersion: 0 },
    { expectedRevision: 0, expectedVersion: 1 },
  ])
    expect(() =>
      nativeTaskStatus(projectId, "not_started", {
        variantId: standard,
        ...version,
      }),
    ).toThrow(ConflictError);
});

async function configure(
  projectId: string,
  fields: VariantCatalog["variants"][number]["fields"] = [],
) {
  const variantId = crypto.randomUUID();
  const lifecycleId = crypto.randomUUID();
  const first = crypto.randomUUID();
  const second = crypto.randomUUID();
  const done = crypto.randomUUID();
  const standard = standardTaskConfiguration(projectId).catalog;
  await publishVariantCatalog(context(), { objectKey: "task", scopeId: projectId }, 0, {
    defaultVariantId: variantId,
    variants: [...standard.variants, { id: variantId, name: "Issue", lifecycleId, fields }],
    lifecycles: [
      ...standard.lifecycles,
      {
        id: lifecycleId,
        name: "Issue workflow",
        initialStateId: first,
        states: [
          { id: first, name: "Triage", category: "in_progress" },
          { id: second, name: "Working", category: "in_progress" },
          { id: done, name: "Done", category: "completed" },
        ],
        transitions: [
          { from: first, to: second },
          { from: second, to: done },
        ],
      },
    ],
  });
  return { variantId, first, second, done };
}

test("task creates map the initial state and reject conflicting status and unauthorized variants", async () => {
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Configured" });
  const config = await configure(project.entityId);
  const task = await repos.tasks.create({ projectEntityId: project.entityId, title: "Issue" });
  expect(task.status).toBe("in_progress");
  expect(await f.db.select().from(objectVariantRecords)).toMatchObject([
    {
      entityId: task.entityId,
      variantId: config.variantId,
      stateId: config.first,
      version: 1,
    },
  ]);
  expect(
    await rejection(
      repos.tasks.create({
        projectEntityId: project.entityId,
        title: "Conflict",
        status: "completed",
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(
    await rejection(
      f.forActor(f.bob).tasks.create({
        projectEntityId: project.entityId,
        title: "Private",
        variant: {
          expectedRevision: 1,
          expectedVersion: 0,
          variantId: config.variantId,
        },
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect((await repos.tasks.list(project.entityId)).map((row) => row.title)).toEqual(["Issue"]);
});

test("same-category transitions stay object-only and stale or invalid writes roll back", async () => {
  const x = await subscriptionFixture(f);
  const config = await configure(x.project.entityId);
  const task = await x.alice.tasks.create({ projectEntityId: x.project.entityId, title: "Issue" });
  const ordinary = await x.subscribe({
    scope: "record",
    recordId: task.entityId,
    groups: ["content", "progress"],
    instructions: "Report normal task edits.",
  });
  const variant = { expectedRevision: 1, expectedVersion: 1, stateId: config.second };
  expect(await updateTask(context(), task.entityId, { variant })).toMatchObject({
    status: "in_progress",
  });
  expect((await x.reload(ordinary)).eventsMatched).toBe(0);
  const audits = await x.alice.activity.list(task.entityId);
  expect(audits.items.filter((row) => row.action === "updated")).toHaveLength(1);
  expect(audits.items.filter((row) => row.action === "status_changed")).toHaveLength(0);
  expect(
    await rejection(
      x.alice.tasks.update(task.entityId, {
        title: "Stale",
        variant,
      }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect(
    await rejection(x.alice.tasks.update(task.entityId, { status: "not_started" })),
  ).toBeInstanceOf(ValidationError);
  expect(await x.alice.tasks.get(task.entityId)).toMatchObject({
    title: "Issue",
    status: "in_progress",
  });
  expect(await x.alice.activity.list(task.entityId)).toEqual(audits);
  expect(
    await x.alice.tasks.update(task.entityId, {
      status: "completed",
    }),
  ).toMatchObject({ status: "completed" });
  expect((await x.reload(ordinary)).eventsMatched).toBe(1);
});

test.each([false, true])(
  "one transition matches native and extension scalars from the same operation (status changes: %s)",
  async (statusChanges) => {
    const x = await subscriptionFixture(f);
    const field = columnDefinition.parse({
      id: crypto.randomUUID(),
      name: "Resolution",
      type: "text",
    });
    await provisionExtensionFields(context(), {
      objectKey: "task",
      owner: "workspace",
      fields: [field],
      expectedSchemaVersion: 0,
    });
    const config = await configure(x.project.entityId, [
      {
        fieldId: field.id,
        defaultValue: "Pending",
      },
    ]);
    const task = await x.alice.tasks.create({
      projectEntityId: x.project.entityId,
      title: "Before",
    });
    if (statusChanges)
      await x.alice.tasks.update(task.entityId, {
        variant: { expectedRevision: 1, expectedVersion: 1, stateId: config.second },
      });
    const subscription = await x.subscribe({
      scope: "record",
      recordId: task.entityId,
      groups: ["content"],
      instructions: "Report the combined transition.",
    });
    await bindObjectFields(context(), subscription.id, {
      definitionId: "task",
      expectedRevision: 0,
      fields: [
        { id: "title", type: "text" },
        { id: "priority", type: "select" },
        { id: field.id, type: "text" },
      ],
      conditions: [
        { fieldId: "title", operator: "equals", value: "After" },
        { fieldId: "priority", operator: "equals", value: "high" },
        { fieldId: field.id, operator: "equals", value: "Resolved" },
      ],
      variant: {
        scopeId: x.project.entityId,
        variantId: config.variantId,
        expectedRevision: 1,
        fromStateId: statusChanges ? config.second : config.first,
        toStateId: statusChanges ? config.done : config.second,
      },
    });
    const ordinary = await x.subscribe({
      scope: "record",
      recordId: task.entityId,
      groups: ["content"],
      changedFields: ["title"],
      instructions: "Keep normal title delivery.",
    });
    const before = await x.alice.activity.list(task.entityId);
    await updateTask(context(), task.entityId, {
      title: "After",
      priority: "high",
      variant: {
        expectedRevision: 1,
        expectedVersion: statusChanges ? 2 : 1,
        stateId: statusChanges ? config.done : config.second,
      },
      variantExtensions: {
        expectedSchemaVersion: 1,
        expectedVersion: 1,
        set: { [field.id]: "Resolved" },
      },
    });
    expect((await x.reload(subscription)).eventsMatched).toBe(1);
    expect((await x.reload(ordinary)).eventsMatched).toBe(1);
    const audits = await f.db
      .select()
      .from(entityActivity)
      .where(eq(entityActivity.entityId, task.entityId));
    const newAudits = audits.filter((audit) => !before.items.some((old) => old.id === audit.id));
    expect(newAudits).toHaveLength(4);
    const lifecycle = newAudits.find((audit) =>
      statusChanges
        ? audit.action === "status_changed"
        : audit.action === "updated" && !audit.changes,
    );
    expect(lifecycle).toBeDefined();
    const items = (await x.items()).filter(
      (item) =>
        item.sourceRef.source === "subscription_event" &&
        item.sourceRef.subscriptionId === subscription.id,
    );
    expect(items).toHaveLength(1);
    expect(items[0]!.sourceRef).toMatchObject({ activityIds: [lifecycle!.id] });
  },
);

test("a title-only edit matches its selected variant on the existing title activity", async () => {
  const x = await subscriptionFixture(f);
  const config = await configure(x.project.entityId);
  const task = await x.alice.tasks.create({
    projectEntityId: x.project.entityId,
    title: "Before",
  });
  const subscription = await x.subscribe({
    scope: "record",
    recordId: task.entityId,
    groups: ["content"],
    instructions: "Report title edits on this variant.",
  });
  await bindObjectFields(context(), subscription.id, {
    definitionId: "task",
    expectedRevision: 0,
    fields: [{ id: "title", type: "text" }],
    conditions: [{ fieldId: "title", operator: "equals", value: "After" }],
    variant: {
      scopeId: x.project.entityId,
      variantId: config.variantId,
      expectedRevision: 1,
    },
  });
  const ordinary = await x.subscribe({
    scope: "record",
    recordId: task.entityId,
    groups: ["content"],
    changedFields: ["title"],
    instructions: "Keep ordinary title delivery.",
  });
  const before = await x.alice.activity.list(task.entityId);
  const selection = await f.db
    .select()
    .from(objectVariantRecords)
    .where(eq(objectVariantRecords.entityId, task.entityId));
  await updateTask(context(), task.entityId, { title: "After" });
  expect((await x.reload(subscription)).eventsMatched).toBe(1);
  expect((await x.reload(ordinary)).eventsMatched).toBe(1);
  const audits = await x.alice.activity.list(task.entityId);
  const newAudits = audits.items.filter(
    (audit) => !before.items.some((old) => old.id === audit.id),
  );
  expect(newAudits).toMatchObject([{ action: "title_changed" }]);
  expect(
    await f.db
      .select()
      .from(objectVariantRecords)
      .where(eq(objectVariantRecords.entityId, task.entityId)),
  ).toEqual(selection);
  const items = (await x.items()).filter(
    (item) =>
      item.sourceRef.source === "subscription_event" &&
      item.sourceRef.subscriptionId === subscription.id,
  );
  expect(items).toHaveLength(1);
  expect(items[0]!.sourceRef).toMatchObject({ activityIds: [newAudits[0]!.id] });
});

test("source-message agent creation applies defaults and combined extension transitions atomically", async () => {
  await f.verifyEmails();
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Source variants" });
  const field = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Resolution",
    type: "text",
  });
  await provisionExtensionFields(context(), {
    objectKey: "task",
    owner: "workspace",
    fields: [field],
    expectedSchemaVersion: 0,
  });
  const config = await configure(project.entityId, [
    {
      fieldId: field.id,
      required: true,
      defaultValue: "Pending",
    },
  ]);
  const chat = f.messaging("alice");
  const channel = await chat.createConversation({ kind: "channel", name: "source" });
  const message = await chat.sendMessage(channel.id, "Investigate");
  const actions = agentActions(
    context(),
    { organizationId: f.orgA, userId: "alice" },
    {
      entityId: f.alice,
      name: "Alice",
      type: "human",
    },
  );
  const task = await actions.createTask({
    projectId: project.entityId,
    title: "Issue",
    sourceMessageId: message.id,
    useSourceThreadAsDiscussion: true,
  });
  expect(task).toMatchObject({ status: "in_progress", sourceThreadDiscussion: true });
  expect(
    await readObjectExtensions(context(), { objectKey: "task", entityId: task.entityId }),
  ).toMatchObject({ version: 1, values: { [field.id]: "Pending" } });
  await actions.updateTask({
    taskId: task.entityId,
    changes: {
      variant: { expectedRevision: 1, expectedVersion: 1, stateId: config.second },
      variantExtensions: {
        expectedSchemaVersion: 1,
        expectedVersion: 1,
        set: { [field.id]: "Fixed" },
      },
    },
  });
  expect(
    await readObjectExtensions(context(), { objectKey: "task", entityId: task.entityId }),
  ).toMatchObject({ version: 2, values: { [field.id]: "Fixed" } });
  expect(
    await rejection(
      actions.updateTask({
        taskId: task.entityId,
        changes: {
          title: "Invalid",
          variant: { expectedRevision: 1, expectedVersion: 2, stateId: config.done },
          variantExtensions: { expectedSchemaVersion: 1, expectedVersion: 2, clear: [field.id] },
        },
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await repos.tasks.get(task.entityId)).toMatchObject({
    title: "Issue",
    status: "in_progress",
  });
  expect(
    await readObjectExtensions(context(), { objectKey: "task", entityId: task.entityId }),
  ).toMatchObject({ version: 2, values: { [field.id]: "Fixed" } });
});

test("cross-project subtree moves reject configured descendants without losing legacy moves", async () => {
  const repos = f.forActor(f.alice);
  const source = await repos.projects.create({ name: "Source" });
  const destination = await repos.projects.create({ name: "Destination" });
  const parent = await repos.tasks.create({
    projectEntityId: source.entityId,
    title: "Legacy parent",
  });
  await configure(source.entityId);
  const child = await repos.tasks.create({
    projectEntityId: source.entityId,
    parentTaskEntityId: parent.entityId,
    title: "Configured child",
  });
  const before = await repos.activity.list(parent.entityId);
  expect(
    await rejection(
      updateTask(context(), parent.entityId, {
        title: "Moved",
        projectId: destination.entityId,
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await repos.tasks.get(parent.entityId)).toMatchObject(parent);
  expect(await repos.tasks.get(child.entityId)).toMatchObject(child);
  expect(await repos.activity.list(parent.entityId)).toEqual(before);
  await repos.tasks.move(child.entityId, source.entityId, source.entityId, null);
  expect((await repos.tasks.get(child.entityId)).parentTaskEntityId).toBeNull();
  expect(
    await repos.tasks.move(parent.entityId, source.entityId, destination.entityId, null),
  ).toMatchObject({ projectEntityId: destination.entityId });
  expect(
    await f.db
      .select()
      .from(objectVariantRecords)
      .where(eq(objectVariantRecords.entityId, child.entityId)),
  ).toMatchObject([{ scopeId: source.entityId }]);
});

test("ordinary tasks use Standard after first customization without rewriting existing records", async () => {
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Standard" });
  const task = await repos.tasks.create({
    projectEntityId: project.entityId,
    title: "Existing",
    status: "in_review",
  });
  const { catalog } = standardTaskConfiguration(project.entityId);
  const other = crypto.randomUUID();
  catalog.variants.push({ id: other, name: "Note", fields: [] });
  catalog.defaultVariantId = other;
  await publishVariantCatalog(
    context(),
    { objectKey: "task", scopeId: project.entityId },
    0,
    catalog,
  );
  expect(await f.db.select().from(objectVariantRecords)).toEqual([]);
  const metadata = await taskConfiguration(context(), task);
  expect(metadata.variants.selection).toMatchObject({
    variantId: standardTaskConfiguration(project.entityId).catalog.defaultVariantId,
    stateId: catalog.lifecycles[0]!.states.find((state) => state.category === "in_review")!.id,
    version: 0,
  });
  expect(await repos.tasks.update(task.entityId, { status: "completed" })).toMatchObject({
    status: "completed",
  });
  expect(await repos.tasks.update(task.entityId, { status: "in_progress" })).toMatchObject({
    status: "in_progress",
  });
  expect(
    await repos.tasks.create({ projectEntityId: project.entityId, title: "New" }),
  ).toMatchObject({
    status: "not_started",
  });
});

test("unrestricted workflows allow board-column creation but ambiguous status changes need a state", async () => {
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Board" });
  const { catalog } = standardTaskConfiguration(project.entityId);
  const lifecycle = catalog.lifecycles[0]!;
  const review = lifecycle.states.find((state) => state.category === "in_review")!;
  lifecycle.states.push({ id: crypto.randomUUID(), name: "QA", category: "in_review" });
  await publishVariantCatalog(
    context(),
    { objectKey: "task", scopeId: project.entityId },
    0,
    catalog,
  );
  const task = await repos.tasks.create({
    projectEntityId: project.entityId,
    title: "Working",
    status: "in_progress",
  });
  expect(task.status).toBe("in_progress");
  expect(
    await rejection(repos.tasks.update(task.entityId, { status: "in_review" })),
  ).toBeInstanceOf(ValidationError);
  await repos.tasks.update(task.entityId, {
    variant: { expectedRevision: 1, expectedVersion: 1, stateId: review.id },
  });
  expect((await repos.tasks.get(task.entityId)).status).toBe("in_review");
  await repos.tasks.update(task.entityId, {
    variant: { expectedRevision: 1, expectedVersion: 2, stateId: lifecycle.states.at(-1)!.id },
  });
  expect((await repos.tasks.get(task.entityId)).status).toBe("in_review");
  expect(
    await rejection(
      repos.tasks.create({
        projectEntityId: project.entityId,
        title: "Ambiguous",
        status: "in_review",
      }),
    ),
  ).toBeInstanceOf(ValidationError);
});

test("implicit selections accept native writes and safe Standard subtree moves", async () => {
  const repos = f.forActor(f.alice);
  const source = await repos.projects.create({ name: "Source Standard" });
  const destination = await repos.projects.create({ name: "Destination Standard" });
  const { catalog } = standardTaskConfiguration(source.entityId);
  const task = await repos.tasks.create({
    projectEntityId: source.entityId,
    title: "Native",
    variant: {
      expectedRevision: 0,
      expectedVersion: 0,
      stateId: catalog.lifecycles[0]!.states.find((state) => state.category === "completed")!.id,
    },
  });
  expect(task.status).toBe("completed");
  await publishVariantCatalog(
    context(),
    { objectKey: "task", scopeId: source.entityId },
    0,
    catalog,
  );
  await repos.tasks.update(task.entityId, { status: "in_progress" });
  const child = await repos.tasks.create({
    projectEntityId: source.entityId,
    parentTaskEntityId: task.entityId,
    title: "Child",
    status: "in_review",
  });
  await repos.tasks.move(task.entityId, source.entityId, destination.entityId, null);
  expect(await repos.tasks.get(task.entityId)).toMatchObject({
    projectEntityId: destination.entityId,
    status: "in_progress",
  });
  expect(await repos.tasks.get(child.entityId)).toMatchObject({
    projectEntityId: destination.entityId,
    status: "in_review",
    parentTaskEntityId: task.entityId,
  });
  expect(await f.db.select().from(objectVariantRecords)).toEqual([]);
});

test("task renderer models expose scalar extensions and reject unauthorized or stale combined patches atomically", async () => {
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Fields" });
  const field = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Estimate",
    type: "number",
  });
  await provisionExtensionFields(context(), {
    objectKey: "task",
    owner: "workspace",
    fields: [field],
    expectedSchemaVersion: 0,
  });
  const task = await repos.tasks.create({
    projectEntityId: project.entityId,
    title: "Original",
    variantExtensions: { expectedSchemaVersion: 1, expectedVersion: 0, set: { [field.id]: 3 } },
  });
  const before = await repos.activity.list(task.entityId);
  const stale = {
    title: "Changed",
    variantExtensions: {
      expectedSchemaVersion: 1,
      expectedVersion: 0,
      set: { [field.id]: 8 },
    },
  };
  expect(await rejection(repos.tasks.update(task.entityId, stale))).toBeInstanceOf(ConflictError);
  expect(
    await rejection(
      f.forActor(f.bob).tasks.update(task.entityId, {
        ...stale,
        variantExtensions: { ...stale.variantExtensions, expectedVersion: 1 },
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await repos.tasks.get(task.entityId)).toMatchObject({ title: "Original" });
  expect(await repos.activity.list(task.entityId)).toEqual(before);
  const summaries = await queryTaskSummaries(context(), { projectEntityId: project.entityId });
  const detail = await queryTaskDetail(
    context(),
    { organizationId: f.orgA, userId: "alice" },
    task,
  );
  for (const model of [summaries[0]!.task, detail.detail]) {
    expect(model.extensions).toEqual({ schemaVersion: 1, version: 1, values: { [field.id]: 3 } });
    expect(model.variants.selection?.version).toBe(0);
  }
});

test("MCP status-only transitions validate custom fields from the same atomic update", async () => {
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Combined" });
  const field = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Resolution",
    type: "text",
  });
  await provisionExtensionFields(context(), {
    objectKey: "task",
    owner: "workspace",
    fields: [field],
    expectedSchemaVersion: 0,
  });
  const { catalog } = standardTaskConfiguration(project.entityId);
  catalog.variants[0]!.fields = [{ fieldId: field.id }];
  catalog.lifecycles[0]!.states.find((state) => state.category === "completed")!.requiredFieldIds =
    [field.id];
  await publishVariantCatalog(
    context(),
    { objectKey: "task", scopeId: project.entityId },
    0,
    catalog,
  );
  const task = await repos.tasks.create({ projectEntityId: project.entityId, title: "Resolve" });
  const writes = agentWrites(
    context(),
    { organizationId: f.orgA, userId: "alice" },
    {
      entityId: f.alice,
      name: "Alice",
      type: "human",
    },
  );
  const batch = await writes.updateTasks({
    requestId: crypto.randomUUID(),
    updates: [
      {
        recordId: task.entityId,
        changes: {
          status: "completed",
          extensions: {
            expectedSchemaVersion: 1,
            expectedVersion: 0,
            set: { [field.id]: "Fixed" },
          },
        },
      },
    ],
  });
  const result = batch.records[0]!.detail;
  expect(result.status).toBe("completed");
  expect(result.extensions).toMatchObject({
    schemaVersion: 1,
    version: 1,
    values: { [field.id]: "Fixed" },
  });
});

test("virtual native selections cannot use a move to bypass a customized Standard lifecycle", async () => {
  const repos = f.forActor(f.alice);
  const source = await repos.projects.create({ name: "Restricted Standard" });
  const destination = await repos.projects.create({ name: "Other" });
  const task = await repos.tasks.create({
    projectEntityId: source.entityId,
    title: "Bound",
    status: "in_progress",
  });
  const { catalog } = standardTaskConfiguration(source.entityId);
  catalog.lifecycles[0]!.transitions = [];
  await publishVariantCatalog(
    context(),
    { objectKey: "task", scopeId: source.entityId },
    0,
    catalog,
  );
  expect(
    await rejection(repos.tasks.move(task.entityId, source.entityId, destination.entityId, null)),
  ).toBeInstanceOf(ValidationError);
  expect(await repos.tasks.get(task.entityId)).toMatchObject({
    entityId: task.entityId,
    projectEntityId: source.entityId,
    status: "in_progress",
  });
  expect(await f.db.select().from(objectVariantRecords)).toEqual([]);
});
