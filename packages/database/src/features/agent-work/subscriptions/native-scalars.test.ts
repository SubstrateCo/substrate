import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { entityActivity, agentWorkItems } from "../../../schema";
import { subscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { discardEffects } from "../../../testing/database/connection";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { recordActivities, recordActivity } from "../../activity/activity";
import { dealObject } from "../../crm/deals/object";
import { libraryRepository } from "../../files/library/library";
import { taskObject } from "../../tasks/object";
import { subscriptionEventBodies } from "./events/delivery";
import { objectBindingLive } from "./object-binding-live";
import { bindObjectFields } from "./object-bindings";
import { compatibleBinding, workflowDefinition } from "./object-definitions";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { z } from "zod";

const f = setupDatabase();
const context = (actorEntityId = f.alice) =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId });

test("reordered insert results keep duplicate actions tied to their own private patch and return order", async () => {
  const x = await subscriptionFixture(f);
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    groups: ["content"],
    instructions: "Watch matching priorities.",
  });
  await bindObjectFields(context(), subscription.id, {
    definitionId: "task",
    expectedRevision: 0,
    fields: [{ id: "priority", type: "select" }],
    conditions: [{ fieldId: "priority", operator: "equals", value: "high" }],
  });
  const legacy = await x.subscribe({
    scope: "type",
    recordTypes: ["task"],
    groups: ["content"],
    instructions: "Report ordinary task edits.",
  });
  let insertedIds: string[] = [];
  const db = new Proxy(f.db, {
    get(target, property: keyof typeof f.db) {
      if (property !== "insert") return target[property];
      return (table: PgTable) => {
        if (table !== entityActivity) return target.insert(table);
        const builder = target.insert(entityActivity);
        return new Proxy(builder, {
          get(valuesBuilder, name: keyof typeof builder) {
            if (name !== "values") return valuesBuilder[name];
            return (
              input: typeof entityActivity.$inferInsert | (typeof entityActivity.$inferInsert)[],
            ) => {
              const values = Array.isArray(input) ? input : [input];
              insertedIds = z
                .array(z.object({ id: z.uuid() }))
                .parse(values)
                .map(({ id }) => id);
              const query = valuesBuilder.values(values);
              const execute = query.execute.bind(query);
              query.execute = async () => {
                const rows = await execute();
                rows.reverse();
                return rows;
              };
              return query;
            };
          },
        });
      };
    },
  });
  const events = await recordActivities(
    new RepositoryContext(discardEffects(db), { organizationId: f.orgA, actorEntityId: f.alice }),
    [
      {
        entityId: x.task.entityId,
        action: "priority_changed",
        objectOnly: true,
        objectChanges: [{ fieldId: "priority", before: "low", after: "high" }],
      },
      {
        entityId: x.task.entityId,
        action: "priority_changed",
        objectChanges: [{ fieldId: "priority", before: "high", after: "low" }],
      },
    ],
  );
  expect(events).toHaveLength(2);
  expect(events.map(({ id }) => id)).toEqual(insertedIds);
  expect(events[0]!.id).not.toBe(events[1]!.id);
  const items = await x.items();
  expect(items).toHaveLength(2);
  expect(items.map(({ sourceRef }) => sourceRef)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ subscriptionId: subscription.id, activityIds: [events[0]!.id] }),
      expect.objectContaining({ subscriptionId: legacy.id, activityIds: [events[1]!.id] }),
    ]),
  );
  expect(events).toEqual(events.map(({ id, action }) => ({ id, action })));
  expect(JSON.stringify(items)).not.toContain('"high"');
  const audits = await f.db
    .select()
    .from(entityActivity)
    .where(
      and(
        eq(entityActivity.entityId, x.task.entityId),
        eq(entityActivity.action, "priority_changed"),
      ),
    );
  expect(audits.map(({ changes }) => changes)).toEqual([null, null]);
});

test("private native patches add no queries to an unwatched activity write", async () => {
  const company = await f.forActor(f.alice).companies.createCompany({ name: "Acme" });
  const tracked = recordQueries();
  const ctx = new RepositoryContext(tracked.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const input = {
    entityId: company.entityId,
    action: "updated" as const,
    changedFields: ["name" as const],
  };
  await recordActivity(ctx, input);
  const budget = tracked.queries.length;
  tracked.queries.length = 0;
  const event = await recordActivity(ctx, {
    ...input,
    objectChanges: [{ fieldId: "name", before: "Acme", after: "Private value" }],
  });
  expect(tracked.queries).toHaveLength(budget);
  const [stored] = await f.db.select().from(entityActivity).where(eq(entityActivity.id, event.id));
  expect(stored!.changes).toBeNull();
});

test("the internal writer matches typed private patches without persisting their values", async () => {
  const x = await subscriptionFixture(f);
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    groups: ["content"],
    instructions: "Review priority.",
  });
  await bindObjectFields(context(), subscription.id, {
    definitionId: "task",
    expectedRevision: 0,
    fields: [{ id: "priority", type: "select" }],
    conditions: [{ fieldId: "priority", operator: "equals", value: "high" }],
  });
  const event = await context().transaction((ctx) =>
    recordActivity(ctx, {
      entityId: x.task.entityId,
      action: "priority_changed",
      objectChanges: [{ fieldId: "priority", before: "low", after: "high" }],
    }),
  );
  const items = await x.items();
  expect(items).toHaveLength(1);
  expect(items[0]!.sourceRef).toMatchObject({ activityIds: [event.id] });
  const [stored] = await f.db.select().from(entityActivity).where(eq(entityActivity.id, event.id));
  expect(stored!.changes).toBeNull();
});

test("a real Company scalar condition uses private patches and keeps audit and agent output value-free", async () => {
  const x = await subscriptionFixture(f);
  const company = await x.alice.companies.createCompany({ name: "Acme", domain: "old.example" });
  const subscription = await x.subscribe({
    scope: "record",
    recordId: company.entityId,
    groups: ["content"],
    instructions: "Review the company.",
  });
  await bindObjectFields(context(), subscription.id, {
    definitionId: "company",
    expectedRevision: 0,
    fields: [{ id: "domain", type: "text" }],
    conditions: [{ fieldId: "domain", operator: "equals", value: "private.example" }],
  });
  await x.alice.companies.updateCompany(company.entityId, {
    name: "Acme",
    domain: "other.example",
  });
  expect(await x.items()).toEqual([]);
  await x.alice.companies.updateCompany(company.entityId, {
    name: "Acme",
    domain: "private.example",
  });
  const items = await x.items();
  expect(items).toHaveLength(1);
  const [audit] = await f.db
    .select()
    .from(entityActivity)
    .where(
      and(eq(entityActivity.entityId, company.entityId), eq(entityActivity.action, "updated")),
    );
  expect(audit!.changes).toBeNull();
  expect(JSON.stringify(items)).not.toContain("private.example");
  expect((await subscriptionEventBodies(f.db, items)).get(items[0]!.id)).not.toContain(
    "private.example",
  );
  const [live] = await f.db
    .select({
      live: objectBindingLive(
        agentWorkItems.organizationId,
        agentWorkItems.agentActorEntityId,
        agentWorkItems.sourceRef,
      ),
    })
    .from(agentWorkItems)
    .where(eq(agentWorkItems.id, items[0]!.id));
  expect(live!.live).toBe(true);
});

test("a real task priority condition validates its enum and only fires for a changed matching value", async () => {
  const x = await subscriptionFixture(f);
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    groups: ["content"],
    instructions: "Review high priority.",
  });
  const input = {
    definitionId: "task",
    expectedRevision: 0,
    fields: [{ id: "priority", type: "select" as const }],
    conditions: [{ fieldId: "priority", operator: "equals" as const, value: "high" }],
  };
  expect(
    await rejection(
      bindObjectFields(context(), subscription.id, {
        ...input,
        conditions: [{ fieldId: "priority", operator: "equals", value: "invalid" }],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  await bindObjectFields(context(), subscription.id, input);
  await x.alice.tasks.update(x.task.entityId, { priority: "low" });
  expect(await x.items()).toEqual([]);
  await x.alice.tasks.update(x.task.entityId, { priority: "high" });
  expect(await x.items()).toHaveLength(1);
  await x.alice.tasks.update(x.task.entityId, { priority: "high" });
  expect(await x.items()).toHaveLength(1);
});

test("native scalar conditions cannot grant access to private task sources or revoked queued work", async () => {
  const x = await subscriptionFixture(f);
  const bob = f.forActor(f.bob);
  const project = await bob.projects.create({ name: "Private" });
  const task = await bob.tasks.create({ projectEntityId: project.entityId, title: "Before" });
  const subscription = await x.subscribe({
    scope: "type",
    recordTypes: ["task"],
    groups: ["content"],
    instructions: "Watch matching titles.",
  });
  await bindObjectFields(context(), subscription.id, {
    definitionId: "task",
    expectedRevision: 0,
    fields: [{ id: "title", type: "text" }],
    conditions: [{ fieldId: "title", operator: "equals", value: "Review" }],
  });
  expect(
    await rejection(
      recordActivity(context(), {
        entityId: task.entityId,
        action: "title_changed",
        objectChanges: [{ fieldId: "title", before: "Before", after: "Review" }],
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  await bob.tasks.update(task.entityId, { title: "Review" });
  expect(await x.items()).toEqual([]);
  await bob.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "view",
  });
  await bob.tasks.update(task.entityId, { title: "Before" });
  await bob.tasks.update(task.entityId, { title: "Review" });
  const items = await x.items();
  expect(items).toHaveLength(1);
  await bob.permissions.revoke({ entityId: project.entityId, actorEntityId: f.alice });
  const [live] = await f.db
    .select({
      live: objectBindingLive(
        agentWorkItems.organizationId,
        agentWorkItems.agentActorEntityId,
        agentWorkItems.sourceRef,
      ),
    })
    .from(agentWorkItems)
    .where(eq(agentWorkItems.id, items[0]!.id));
  expect(live!.live).toBe(false);
});

test("object-only coverage never broadens an ordinary subscription", async () => {
  const x = await subscriptionFixture(f);
  await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    groups: ["content"],
    instructions: "Existing watch.",
  });
  await context().transaction((ctx) =>
    recordActivity(ctx, {
      entityId: x.task.entityId,
      action: "title_changed",
      objectOnly: true,
      objectChanges: [{ fieldId: "title", before: "Ship", after: "New coverage" }],
    }),
  );
  expect(await x.items()).toEqual([]);
  await context().transaction((ctx) =>
    recordActivity(ctx, {
      entityId: x.task.entityId,
      action: "title_changed",
    }),
  );
  expect(await x.items()).toHaveLength(1);
});

test("live native conditions reject unsafe and unpatched fields without reducing ordinary field watches", () => {
  const deal = workflowDefinition(dealObject("org"));
  for (const id of ["amount", "closedAt", "version", "lostReason", "ownerActorEntityId"]) {
    const field = deal.fields.find((field) => field.id === id);
    expect(
      compatibleBinding(
        field ? [field] : [{ id, type: "text" }],
        [{ fieldId: id, operator: "equals", value: null }],
        deal,
      ),
    ).toBe(false);
  }
  const task = workflowDefinition(taskObject("org"));
  const title = [{ id: "title", type: "text" as const }];
  expect(compatibleBinding(title, [], task)).toBe(true);
  expect(
    compatibleBinding(title, [{ fieldId: "title", operator: "equals", value: "Review" }], task),
  ).toBe(true);
});

test("protected CRM relations match existing audit names once without recording relation values", async () => {
  const x = await subscriptionFixture(f);
  const company = await x.alice.companies.createCompany({ name: "Before" });
  const after = await x.alice.companies.createCompany({ name: "After" });
  const contact = await x.alice.contacts.createContact({ displayName: "Before" });
  const afterContact = await x.alice.contacts.createContact({ displayName: "After" });
  const [stage] = await x.alice.crm.ensurePipeline();
  const input = {
    title: "Sale",
    companyEntityId: company.entityId,
    contactEntityIds: [contact.entityId],
    stageId: stage!.id,
  };
  const deal = await x.alice.crm.createDeal(input);
  const subscription = await x.subscribe({
    scope: "record",
    recordId: deal.entityId,
    groups: ["content"],
    instructions: "Watch relations.",
  });
  const binding = await bindObjectFields(context(), subscription.id, {
    definitionId: "deal",
    expectedRevision: 0,
    fields: [
      { id: "companyEntityId", type: "record", multiple: false },
      { id: "contactEntityIds", type: "record", multiple: true },
    ],
  });
  expect(binding.fields.map(({ id, multiple }) => ({ id, multiple }))).toEqual([
    { id: "companyEntityId", multiple: false },
    { id: "contactEntityIds", multiple: true },
  ]);
  await x.alice.crm.updateDeal(deal.entityId, deal.version, {
    ...input,
    companyEntityId: after.entityId,
    contactEntityIds: [afterContact.entityId],
  });
  expect(await x.items()).toHaveLength(1);
  expect((await x.reload(subscription)).eventsMatched).toBe(1);
  const [audit] = await f.db
    .select()
    .from(entityActivity)
    .where(and(eq(entityActivity.entityId, deal.entityId), eq(entityActivity.action, "updated")));
  expect(audit!.changedFields).toEqual(["company", "contacts"]);
  expect(audit!.changes).toBeNull();
});

test("a protected file folder field matches its historical alias once without value conditions", async () => {
  await f.verifyEmails();
  const x = await subscriptionFixture(f);
  const ctx = new RepositoryContext(f.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
    userId: "alice",
  });
  const library = libraryRepository(ctx);
  const folder = await library.createFolder(
    createFolder.parse({ requestId: crypto.randomUUID(), name: "Subject" }),
  );
  const parent = await library.createFolder(
    createFolder.parse({ requestId: crypto.randomUUID(), name: "Parent" }),
  );
  const subscription = await x.subscribe({
    scope: "record",
    recordId: folder.entityId,
    groups: ["content"],
    instructions: "Watch folder moves.",
    changedFields: ["folder"],
  });
  const input = {
    definitionId: "file_folder",
    expectedRevision: 0,
    fields: [{ id: "parentFolderId", type: "record" as const, multiple: false }],
  };
  expect(
    await rejection(
      bindObjectFields(ctx, subscription.id, {
        ...input,
        conditions: [{ fieldId: "parentFolderId", operator: "equals", value: parent.entityId }],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  await bindObjectFields(ctx, subscription.id, input);
  await library.update(
    updateFileRecord.parse({
      requestId: crypto.randomUUID(),
      recordId: folder.entityId,
      parentFolderId: parent.entityId,
      confirmAccessChange: true,
    }),
  );
  expect(await x.reload(subscription)).toMatchObject({ status: "active", scope: "record" });
  expect(await f.accessLevel(x.agent.actorId, folder.entityId)).toBe("owner");
  expect(await x.items()).toHaveLength(1);
  expect((await x.reload(subscription)).eventsMatched).toBe(1);
  const [audit] = await f.db
    .select()
    .from(entityActivity)
    .where(and(eq(entityActivity.entityId, folder.entityId), eq(entityActivity.action, "updated")));
  expect(audit!.changedFields).toEqual(["folder"]);
  expect(audit!.changes).toBeNull();
});

test("task status retains its existing progress watch without adding a content-binding workflow", async () => {
  const x = await subscriptionFixture(f);
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    groups: ["progress"],
    changedFields: ["status"],
    instructions: "Watch task progress.",
  });
  await x.alice.tasks.update(x.task.entityId, { status: "completed" });
  expect(await x.items()).toHaveLength(1);
  expect((await x.reload(subscription)).eventsMatched).toBe(1);
  const [audit] = await f.db
    .select()
    .from(entityActivity)
    .where(
      and(
        eq(entityActivity.entityId, x.task.entityId),
        eq(entityActivity.action, "status_changed"),
      ),
    );
  expect(audit!.changes).toBeNull();
  const definition = workflowDefinition(taskObject(f.orgA));
  expect(compatibleBinding([{ id: "status", type: "select" }], [], definition)).toBe(false);
});
import { createFolder, updateFileRecord } from "@substrate/contracts/files/library";
