import { RepositoryContext } from "../../../core/repository-context";
import { entityActivity } from "../../../schema";
import { subscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../testing/database/database";
import { provisionExtensionFields } from "../../objects/extensions/catalog";
import { patchObjectExtensions } from "../../objects/extensions/repository";
import { boundObjectEvents } from "./events/object-match";
import { bindObjectFields } from "./object-bindings";
import { agentObjectBindings } from "./object-bindings.schema";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const context = (actorEntityId = f.alice) =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId });
const ready = () => new Date(Date.now() + 70_000);

test("a type-wide title binding skips private tasks without retiring readable work", async () => {
  const x = await subscriptionFixture(f);
  const bob = f.forActor(f.bob);
  const project = await bob.projects.create({ name: "Private" });
  const task = await bob.tasks.create({ projectEntityId: project.entityId, title: "Private" });
  const subscription = await x.subscribe({
    scope: "type",
    recordTypes: ["task"],
    groups: ["content"],
    instructions: "Watch task titles.",
  });
  const binding = await bindObjectFields(context(), subscription.id, {
    definitionId: "task",
    expectedRevision: 0,
    fields: [{ id: "title", type: "text" }],
  });
  await bob.tasks.update(task.entityId, { title: "Still private" });
  expect(await x.items()).toEqual([]);
  const [current] = await f.db
    .select()
    .from(agentObjectBindings)
    .where(eq(agentObjectBindings.subscriptionId, subscription.id));
  expect(current!.disabledReason).toBeNull();
  await x.alice.tasks.update(x.task.entityId, { title: "Readable" });
  expect((await x.items()).map((item) => item.sourceRef)).toEqual([
    expect.objectContaining({ subscriptionId: subscription.id }),
  ]);
  const event = (entityId: string) => ({
    id: crypto.randomUUID(),
    createdAt: new Date(binding.activatedAt.getTime() + 1),
    entityId,
    entityType: "task" as const,
    action: "title_changed" as const,
    changedFields: [],
    accessEntityId: null,
    responsibleActorEntityId: null,
  });
  const readable = event(x.task.entityId);
  expect(
    await boundObjectEvents(
      f.db,
      await x.reload(subscription),
      binding,
      [event(task.entityId), readable],
      new Set(),
    ),
  ).toEqual([{ activityId: readable.id, entityId: x.task.entityId, entityType: "task" }]);
});

test("an exact record binding stays disabled after observed owner access loss", async () => {
  const x = await subscriptionFixture(f);
  const bob = f.forActor(f.bob);
  const project = await bob.projects.create({ name: "Shared then private" });
  const task = await bob.tasks.create({ projectEntityId: project.entityId, title: "Task" });
  await bob.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "view",
  });
  const subscription = await x.subscribe({
    scope: "record",
    recordId: task.entityId,
    groups: ["content"],
    instructions: "Watch this task.",
  });
  await bindObjectFields(context(), subscription.id, {
    definitionId: "task",
    expectedRevision: 0,
    fields: [{ id: "title", type: "text" }],
  });
  await bob.permissions.revoke({ entityId: project.entityId, actorEntityId: f.alice });
  await bob.tasks.update(task.entityId, { title: "Private" });
  const [binding] = await f.db
    .select()
    .from(agentObjectBindings)
    .where(eq(agentObjectBindings.subscriptionId, subscription.id));
  expect(binding!.disabledReason).toBe("owner_access_lost");
  await bob.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "view",
  });
  await bob.tasks.update(task.entityId, { title: "Restored" });
  expect(await x.items()).toEqual([]);
});

test("native company changed-field watches use the same subscription path", async () => {
  const x = await subscriptionFixture(f);
  const company = await x.alice.companies.createCompany({ name: "Acme", summary: "" });
  const subscription = await x.subscribe({
    scope: "record",
    recordId: company.entityId,
    groups: ["content"],
    instructions: "Review company changes.",
  });
  await bindObjectFields(context(), subscription.id, {
    definitionId: "company",
    expectedRevision: 0,
    fields: [{ id: "domain", type: "text" }],
  });
  await x.alice.companies.updateCompany(company.entityId, {
    name: "Acme",
    domain: "example.com",
    summary: "",
  });
  const [item] = await x.items();
  expect(item!.sourceRef).toMatchObject({
    source: "subscription_event",
    subscriptionId: subscription.id,
  });
  expect(await x.items()).toHaveLength(1);
  expect(await x.claim({}, ready())).toHaveLength(1);
});

test("native task action fields honor the existing owner filter and shared definition", async () => {
  const x = await subscriptionFixture(f);
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    groups: ["content"],
    changedFields: ["title"],
    instructions: "Watch the task title.",
  });
  await bindObjectFields(context(), subscription.id, {
    definitionId: "task",
    expectedRevision: 0,
    fields: [{ id: "title", type: "text" }],
  });
  await x.alice.tasks.update(x.task.entityId, { title: "Revised" });
  const [item] = await x.items();
  expect(await x.items()).toHaveLength(1);
  expect(item!.sourceRef).toMatchObject({
    source: "subscription_event",
    subscriptionId: subscription.id,
  });
  expect(await x.claim({}, ready())).toHaveLength(1);
});

test("a Company extension uses its authorized shared definition and typed option condition", async () => {
  const x = await subscriptionFixture(f);
  const fieldId = crypto.randomUUID();
  const draft = crypto.randomUUID();
  const review = crypto.randomUUID();
  await provisionExtensionFields(context(), {
    objectKey: "company",
    owner: "renewal-review",
    expectedSchemaVersion: 0,
    fields: [
      {
        id: fieldId,
        name: "Stage",
        type: "select",
        options: [
          { id: draft, name: "Draft" },
          { id: review, name: "Review" },
        ],
      },
    ],
  });
  const company = await x.alice.companies.createCompany({ name: "Acme", summary: "" });
  const subscription = await x.subscribe({
    scope: "record",
    recordId: company.entityId,
    groups: ["content"],
    instructions: "Review the renewal.",
  });
  const binding = await bindObjectFields(context(), subscription.id, {
    definitionId: "company",
    expectedRevision: 0,
    fields: [{ id: fieldId, type: "select" }],
    conditions: [{ fieldId, operator: "equals", value: review }],
  });
  expect(binding.fields).toEqual([{ id: fieldId, type: "select", owner: "renewal-review" }]);
  await patchObjectExtensions(context(), {
    objectKey: "company",
    entityId: company.entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: { [fieldId]: draft },
  });
  expect(await x.items()).toEqual([]);
  await patchObjectExtensions(context(), {
    objectKey: "company",
    entityId: company.entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 1,
    set: { [fieldId]: review },
  });
  const [event] = await f.db
    .select()
    .from(entityActivity)
    .where(and(eq(entityActivity.entityId, company.entityId), eq(entityActivity.action, "updated")))
    .orderBy(entityActivity.id);
  const [item] = await x.items();
  expect(await x.items()).toHaveLength(1);
  expect(item!.sourceRef.source).toBe("subscription_event");
  if (item!.sourceRef.source !== "subscription_event") throw new Error("Missing matched work");
  const [source] = await f.db
    .select()
    .from(entityActivity)
    .where(eq(entityActivity.id, item!.sourceRef.activityIds[0]!));
  expect(source!.changes).toEqual({ before: { [fieldId]: draft }, after: { [fieldId]: review } });
  expect(source!.id).not.toBe(event!.id);
});
