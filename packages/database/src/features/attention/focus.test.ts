import { needsYouItems } from "@substrate/contracts/agent-work";
import { columnDefinition } from "@substrate/contracts/objects/fields";
import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { organizationApps } from "../../core/apps/schema";
import { objectExtensionSchemas } from "../../core/objects/extensions/schema";
import { entityGrants } from "../../core/permissions/schema";
import { RepositoryContext } from "../../core/repository-context";
import { attentionScenario, orgC } from "../../testing/agent-work/attention";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries } from "../../testing/queries";
import { queryNeedsYou } from "../agent-work/status/needs-you";
import { statusViews } from "../agent-work/status/status";
import { notifications } from "../notifications/schema";
import { provisionExtensionFields } from "../objects/extensions/catalog";
import { publishVariantCatalog } from "../objects/variants/catalog";
import { createFocusRepository } from "./focus";
import { accountAttentionKeys } from "./summary";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();

async function readFocus() {
  const identity = { userId: "alice", organizationId: f.orgA };
  const { db, queries } = recordQueries();
  const ctx = new RepositoryContext(db, { ...identity, actorEntityId: f.alice });
  const { work } = await createFocusRepository(ctx, identity, true).list();
  return { work, count: queries.length };
}

test("Focus batches completion permissions, excludes private projects and denies view-only completion", async () => {
  const alice = f.forActor(f.alice);
  const bob = f.forActor(f.bob);
  const due = { title: "Due", assigneeActorEntityId: f.alice, dueDate: "2020-01-01" };
  const own = await alice.projects.create({ name: "Personal" });
  const task = await alice.tasks.create({ ...due, projectEntityId: own.entityId });
  const single = await readFocus();
  expect(single.work).toMatchObject([
    { entityId: task.entityId, completion: { status: "completed" } },
  ]);
  const shared = await bob.projects.create({ name: "Shared" });
  const grant = { entityId: shared.entityId, actorEntityId: f.alice };
  await bob.permissions.grant({ ...grant, level: "view" });
  const other = await bob.tasks.create({ ...due, projectEntityId: shared.entityId });
  const mixed = await readFocus();
  expect(mixed.work).toHaveLength(2);
  expect(mixed.work.find((row) => row.entityId === other.entityId)?.completion).toBeNull();
  await bob.permissions.grant({ ...grant, level: "edit" });
  await f.db.delete(notifications);
  const edited = await readFocus();
  expect(edited.work.find((row) => row.entityId === other.entityId)?.completion).toEqual({
    status: "completed",
  });
  expect(edited.count).toBeLessThanOrEqual(single.count);
  // Simulate a stale assignment after access loss. Assignment alone cannot grant visibility.
  await f.db
    .delete(entityGrants)
    .where(
      and(eq(entityGrants.entityId, shared.entityId), eq(entityGrants.actorEntityId, f.alice)),
    );
  expect((await readFocus()).work).toEqual(single.work);
});

test("retired status removes completion and disabling Tasks removes work and destinations", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Plan" });
  const task = await alice.tasks.create({
    title: "Due",
    projectEntityId: project.entityId,
    assigneeActorEntityId: f.alice,
    dueDate: "2020-01-01",
  });
  // Simulate unavailable status directly: the command protects workflow fields.
  await f.db.insert(objectExtensionSchemas).values({
    organizationId: f.orgA,
    objectKey: "task",
    retiredFieldIds: ["status"],
  });
  expect((await readFocus()).work).toMatchObject([{ entityId: task.entityId, completion: null }]);
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tasks")));
  expect((await readFocus()).work).toEqual([]);
  expect(await alice.projects.taskDestinations()).toEqual([]);
});

test("Focus supplies only a permitted versioned workflow transition", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Review" });
  const ctx = new RepositoryContext(f.db, {
    userId: "alice",
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  const { catalog } = standardTaskConfiguration(project.entityId);
  const workflow = catalog.lifecycles[0]!;
  const done = workflow.states.find((state) => state.category === "completed")!;
  const scope = { objectKey: "task" as const, scopeId: project.entityId };
  await publishVariantCatalog(ctx, scope, 0, catalog);
  const task = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Due",
    assigneeActorEntityId: f.alice,
    dueDate: "2020-01-01",
  });
  const single = await readFocus();
  const [row] = single.work;
  expect(row?.completion).toEqual({
    variant: { stateId: done.id, expectedRevision: 1, expectedVersion: 1 },
  });
  await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Second",
    assigneeActorEntityId: f.alice,
    dueDate: "2020-01-02",
  });
  const pair = await readFocus();
  expect(pair.work.map((item) => item.completion)).toEqual([row!.completion, row!.completion]);
  expect(pair.count).toBeLessThanOrEqual(single.count);
  workflow.transitions = [];
  await publishVariantCatalog(ctx, scope, 1, catalog);
  const [blocked] = (await readFocus()).work;
  expect(blocked?.entityId).toBe(task.entityId);
  expect(blocked?.completion).toBeNull();
  const field = columnDefinition.parse({
    id: crypto.randomUUID(),
    type: "text",
    name: "Resolution",
  });
  await provisionExtensionFields(ctx, {
    objectKey: "task",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields: [field],
  });
  workflow.transitions = [
    { from: workflow.initialStateId, to: done.id, requiredFieldIds: [field.id] },
  ];
  await publishVariantCatalog(ctx, scope, 2, catalog);
  expect((await readFocus()).work.map((item) => item.completion)).toEqual([null, null]);
});

/** The keys of the rows Focus shows in a workspace: the Needs you list and the Focus list. */
async function shownKeys(userId: string, organizationId: string) {
  const { requests, turns, items, agents } = needsYouItems(
    await queryNeedsYou(f.db, { userId, organizationId }),
    await statusViews(f.db, { userId, organizationId }),
  );
  const focus = await (await f.forSession(userId, organizationId)).focus.list();
  return [
    ...requests.map((request) => `request:${request.id}`),
    ...turns.map((turn) => `turn:${turn.id}`),
    ...items.map((item) => `item:${item.id}`),
    ...agents.map((agent) => `agent:${agent.userAgentId}`),
    ...focus.updates.map((item) => item.groupKey),
    ...focus.work.map((row) => `entity:${row.entityId}`),
    ...focus.routines.map((routine) => `routine:${routine.id}`),
    ...focus.accessRequests.map((request) => `access:${request.id}`),
    ...focus.invitations.map((row) =>
      row.kind === "sharing" ? `sharing:${row.id}` : `invitation:${row.id}`,
    ),
  ];
}

test("Focus lists exactly the rows that attention counts", async () => {
  await attentionScenario(f);
  const counted = await accountAttentionKeys(f.db, "alice");
  const account = counted.filter((row) => row.organizationId === null).map((row) => row.key);
  expect(account).toEqual(["invitation:alice-to-e"]);
  for (const organizationId of [f.orgA, f.orgB, orgC]) {
    const shown = await shownKeys("alice", organizationId);
    // Each row is one key, and the workspace's rows are its counted keys plus the account's.
    expect(new Set(shown).size).toBe(shown.length);
    expect(shown.toSorted()).toEqual(
      [
        ...counted.filter((row) => row.organizationId === organizationId).map((row) => row.key),
        ...account,
      ].toSorted(),
    );
  }
  // Workspace A has a row of every kind.
  const kinds = new Set(
    (await shownKeys("alice", f.orgA)).map((key) => key.slice(0, key.indexOf(":"))),
  );
  expect([...kinds].toSorted((a, b) => a.localeCompare(b))).toEqual([
    "agent",
    "entity",
    "invitation",
    "item",
    "request",
    "routine",
    "sharing",
    "thread",
    "turn",
  ]);
});
