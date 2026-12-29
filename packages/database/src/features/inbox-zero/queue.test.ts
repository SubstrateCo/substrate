import type { InboxConfig, InboxItem, InboxSource } from "@substrate/contracts/inbox-zero";

import { organizationApps } from "../../core/apps/schema";
import { entities } from "../../core/entities/schema";
import { objectExtensionSchemas } from "../../core/objects/extensions/schema";
import { entityGrants } from "../../core/permissions/schema";
import { RepositoryContext } from "../../core/repository-context";
import { ValidationError } from "../../errors";
import { agentIdentity } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { planNodes } from "../../testing/plans";
import { recordQueries } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { messagingParticipants } from "../messaging/schema";
import { listInbox } from "./queue";
import { expect, test } from "bun:test";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";

const f = setupDatabase();

function context(actorEntityId = f.alice, disabledApps?: readonly "tasks"[]) {
  return RepositoryContext.forRead(f.db, {
    organizationId: f.orgA,
    actorEntityId,
    disabledApps,
  });
}

function tasks(projectId: string | null, enabled = true): InboxSource {
  return { id: crypto.randomUUID(), name: "Tasks", kind: "tasks", projectId, enabled };
}

function channel(conversationId: string): InboxSource {
  return {
    id: crypto.randomUUID(),
    name: "Channel",
    kind: "channel",
    conversationId,
    enabled: true,
  };
}

function config(...sources: InboxSource[]): InboxConfig {
  return { revision: 1, defaultView: false, sources };
}

function itemId(item: InboxItem) {
  return item.kind === "task" ? item.entityId : item.messageId;
}

test("Inbox groups by configured source order and deduplicates before counting and paging", async () => {
  const alice = f.forActor(f.alice);
  const chat = f.messaging("alice");
  const project = await alice.projects.create({ name: "First project" });
  const other = await alice.projects.create({ name: "Other project" });
  const created = [];
  for (const projectEntityId of [
    project.entityId,
    project.entityId,
    other.entityId,
    other.entityId,
  ]) {
    created.push(
      await alice.tasks.create({
        projectEntityId,
        title: "Assigned work",
        assigneeActorEntityId: f.alice,
      }),
    );
  }
  const conversation = await chat.createConversation({ kind: "channel", name: "Work" });
  const root = await chat.sendMessage(conversation.id, "**Please** review this");
  const disabled = tasks(other.entityId, false);
  const projectSource = tasks(project.entityId);
  const channelSource = channel(conversation.id);
  const all = tasks(null);
  const settings = config(disabled, projectSource, channelSource, all);
  const expectedCounts = {
    [disabled.id]: 0,
    [projectSource.id]: 2,
    [channelSource.id]: 1,
    [all.id]: 2,
  };
  const items: InboxItem[] = [];
  let cursor: string | undefined;
  for (let index = 0; index < 3; index++) {
    const page = await listInbox(context(), settings, { limit: 2, cursor });
    expect(page.total).toBe(5);
    expect(page.counts).toEqual(expectedCounts);
    items.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  }
  expect(cursor).toBeUndefined();
  expect(items.map((item) => item.sourceId)).toEqual([
    projectSource.id,
    projectSource.id,
    channelSource.id,
    all.id,
    all.id,
  ]);
  expect(items.map(itemId).toSorted()).toEqual(
    [...created.map((task) => task.entityId), root.id].toSorted(),
  );
  expect(items[2]).toMatchObject({
    kind: "thread",
    excerpt: "Please review this",
    authorName: "Alice",
    createdAt: root.createdAt.toISOString(),
  });
  const reversed = await listInbox(context(), config(all, projectSource), {});
  expect(reversed.counts).toEqual({ [all.id]: 4, [projectSource.id]: 0 });
  expect(reversed.items.every((item) => item.sourceId === all.id)).toBe(true);
});

test("Inbox tasks exclude closed, archived, deleted, unassigned and inaccessible records", async () => {
  const alice = f.forActor(f.alice);
  const bob = f.forActor(f.bob);
  const project = await alice.projects.create({ name: "Visible" });
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  const create = (title: string, changes = {}) =>
    alice.tasks.create({
      projectEntityId: project.entityId,
      title,
      assigneeActorEntityId: f.alice,
      ...changes,
    });
  const open = await create("Open");
  await create("Completed", { status: "completed" });
  await create("Canceled", { status: "canceled" });
  await create("Other assignee", { assigneeActorEntityId: f.bob });
  await create("Unassigned", { assigneeActorEntityId: null });
  const archived = await create("Archived");
  const deleted = await create("Deleted");
  await f.db
    .update(entities)
    .set({ archivedAt: new Date() })
    .where(eq(entities.entityId, archived.entityId));
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, deleted.entityId));
  const archivedProject = await alice.projects.create({ name: "Archived project" });
  await create("Archived parent", { projectEntityId: archivedProject.entityId });
  await f.db
    .update(entities)
    .set({ archivedAt: new Date() })
    .where(eq(entities.entityId, archivedProject.entityId));
  const privateProject = await bob.projects.create({ name: "Private" });
  await bob.permissions.grant({
    entityId: privateProject.entityId,
    actorEntityId: f.alice,
    level: "view",
  });
  await bob.tasks.create({
    projectEntityId: privateProject.entityId,
    title: "Lost access",
    assigneeActorEntityId: f.alice,
  });
  await f.db
    .delete(entityGrants)
    .where(
      and(
        eq(entityGrants.entityId, privateProject.entityId),
        eq(entityGrants.actorEntityId, f.alice),
      ),
    );
  const outsider = f.forActor(f.outsider, f.orgB);
  const foreignProject = await outsider.projects.create({ name: "Other workspace" });
  await outsider.tasks.create({
    projectEntityId: foreignProject.entityId,
    title: "Foreign",
    assigneeActorEntityId: f.outsider,
  });
  const page = await listInbox(context(), config(tasks(null)), {});
  expect(page.total).toBe(1);
  expect(page.items).toMatchObject([
    { entityId: open.entityId, title: "Open", completion: { status: "completed" } },
  ]);
});

test("Inbox includes only live unsettled channel roots and rechecks channel visibility", async () => {
  const chat = f.messaging("alice");
  const conversation = await chat.createConversation({ kind: "channel", name: "Review" });
  const live = await chat.sendMessage(conversation.id, "Open");
  await chat.sendMessage(conversation.id, "Reply", live.id);
  const settled = await chat.sendMessage(conversation.id, "Settled");
  await chat.settleMessage(settled.id);
  await chat.sendMessage(conversation.id, "Still settled", settled.id);
  const deleted = await chat.sendMessage(conversation.id, "Deleted");
  await chat.deleteMessage(deleted.id);
  const archived = await chat.createConversation({ kind: "channel", name: "Archived" });
  await chat.sendMessage(archived.id, "Archived channel");
  await f.db
    .update(entities)
    .set({ archivedAt: new Date() })
    .where(eq(entities.entityId, archived.id));
  const privateChannel = await f
    .messaging("bob")
    .createConversation({ kind: "channel", name: "Private", private: true });
  await f.messaging("bob").sendMessage(privateChannel.id, "Secret");
  const shared = await f.messaging("bob").createConversation({
    kind: "channel",
    name: "Shared privately",
    private: true,
    emails: ["alice@example.com"],
  });
  const sharedRoot = await f.messaging("bob").sendMessage(shared.id, "Shared work");
  const group = await chat.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  await chat.sendMessage(group.id, "Not a channel");
  const source = channel(conversation.id);
  const settings = config(
    source,
    channel(archived.id),
    channel(privateChannel.id),
    channel(group.id),
    channel(shared.id),
  );
  const page = await listInbox(context(), settings, {});
  expect(page.total).toBe(2);
  expect(page.items.map(itemId)).toEqual([live.id, sharedRoot.id]);
  await chat.leaveConversation(shared.id);
  expect((await listInbox(context(), settings, {})).items.map(itemId)).toEqual([live.id]);
  await chat.reopenMessage(settled.id);
  expect((await listInbox(context(), config(source), {})).items.map(itemId).toSorted()).toEqual(
    [live.id, settled.id].toSorted(),
  );
});

test("agent Inbox uses its owner's assignments and app restrictions, and completion needs edit access", async () => {
  const { actor } = await agentIdentity(f);
  const alice = f.forActor(f.alice);
  const bob = f.forActor(f.bob);
  const project = await bob.projects.create({ name: "Read only" });
  await bob.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "view",
  });
  const task = await bob.tasks.create({
    projectEntityId: project.entityId,
    title: "Owner work",
    assigneeActorEntityId: f.alice,
  });
  const own = await alice.projects.create({ name: "Owner project" });
  await alice.tasks.create({
    projectEntityId: own.entityId,
    title: "Agent work",
    assigneeActorEntityId: actor.entityId,
  });
  const settings = config(tasks(null));
  const page = await listInbox(context(actor.entityId), settings, {});
  expect(page.total).toBe(1);
  expect(page.items).toMatchObject([{ entityId: task.entityId, completion: null }]);
  await bob.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "edit",
  });
  expect((await listInbox(context(actor.entityId), settings, {})).items).toMatchObject([
    { entityId: task.entityId, completion: { status: "completed" } },
  ]);
  expect((await listInbox(context(actor.entityId, ["tasks"]), settings, {})).total).toBe(0);
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tasks")));
  expect((await listInbox(context(), settings, {})).items).toEqual([]);
});

test("retired task fields hide due dates and prevent inline completion without hiding open work", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Retired fields" });
  const task = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Due work",
    assigneeActorEntityId: f.alice,
    dueDate: "2020-01-01",
  });
  const settings = config(tasks(null));
  expect((await listInbox(context(), settings, {})).items).toMatchObject([
    {
      entityId: task.entityId,
      dueDate: "2020-01-01",
      completion: { status: "completed" },
    },
  ]);
  await f.db.insert(objectExtensionSchemas).values({
    organizationId: f.orgA,
    objectKey: "task",
    retiredFieldIds: ["dueDate", "status"],
  });
  const page = await listInbox(context(), settings, {});
  expect(page.total).toBe(1);
  expect(page.items).toMatchObject([{ entityId: task.entityId, dueDate: null, completion: null }]);
});

test("agent channel membership never bypasses its owner's current private-channel access", async () => {
  const { actor } = await agentIdentity(f);
  const bob = f.messaging("bob");
  const conversation = await bob.createConversation({
    kind: "channel",
    name: "Private work",
    private: true,
    emails: ["alice@example.com"],
  });
  const root = await bob.sendMessage(conversation.id, "Owner-visible work");
  await f.db.insert(messagingParticipants).values({
    conversationId: conversation.id,
    organizationId: f.orgA,
    actorEntityId: actor.entityId,
    actorType: "agent",
  });
  const settings = config(channel(conversation.id));
  expect((await listInbox(context(actor.entityId), settings, {})).items.map(itemId)).toEqual([
    root.id,
  ]);
  await f.messaging("alice").leaveConversation(conversation.id);
  expect((await listInbox(context(actor.entityId), settings, {})).total).toBe(0);
});

test("Inbox counts all roots but builds message JSON for at most the page plus one", async () => {
  const chat = f.messaging("alice");
  const conversation = await chat.createConversation({ kind: "channel", name: "Bounded details" });
  for (let index = 0; index < 12; index++) {
    await chat.sendMessage(conversation.id, `${index}: ${"Body ".repeat(400)}`);
  }
  const recorded = recordQueries();
  const reader = RepositoryContext.forRead(recorded.db, context().scope);
  const page = await listInbox(reader, config(channel(conversation.id)), { limit: 2 });
  expect(page.total).toBe(12);
  expect(page.items).toHaveLength(2);
  expect(page.nextCursor).not.toBeNull();
  const index = recorded.queries.findIndex((query) => query.includes("inbox_sources"));
  if (index < 0) throw new Error("No Inbox page query was recorded.");
  // The shared plan helper omits projection expressions. VERBOSE identifies the nodes
  // that construct message JSON, rather than counting cheap key rows or aggregate rows.
  const [row] = await f.db.$client.unsafe(
    `EXPLAIN (ANALYZE, VERBOSE, FORMAT JSON) ${recorded.queries[index]!}`,
    // SAFETY: These are the bound parameters recorded for this exact Drizzle query.
    recorded.parameters[index] as never[],
  );
  const jsonNodes = planNodes(row!["QUERY PLAN"][0].Plan).filter((node) => {
    const output = z.array(z.string()).parse("Output" in node ? node.Output : []);
    return output.some((expression) => expression.startsWith("jsonb_build_object("));
  });
  expect(jsonNodes.length).toBeGreaterThan(0);
  for (const node of jsonNodes) {
    expect(node["Actual Rows"] * node["Actual Loops"]).toBeLessThanOrEqual(3);
  }
});

test("Inbox cursor survives a removed anchor but rejects changed settings and invalid cursors", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Paging" });
  const created = [];
  for (let index = 0; index < 3; index++)
    created.push(
      await alice.tasks.create({
        projectEntityId: project.entityId,
        title: `Task ${index}`,
        assigneeActorEntityId: f.alice,
      }),
    );
  const settings = config(tasks(null));
  const first = await listInbox(context(), settings, { limit: 1 });
  expect(first.nextCursor).not.toBeNull();
  const anchor = itemId(first.items[0]!);
  await f.db.update(entities).set({ deletedAt: new Date() }).where(eq(entities.entityId, anchor));
  const next = await listInbox(context(), settings, { limit: 2, cursor: first.nextCursor! });
  expect(next.total).toBe(2);
  expect(next.items.map(itemId).toSorted()).toEqual(
    created.flatMap((task) => (task.entityId === anchor ? [] : [task.entityId])).toSorted(),
  );
  expect(next.nextCursor).toBeNull();
  expect(
    await rejection(
      listInbox(context(), { ...settings, revision: 2 }, { cursor: first.nextCursor! }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await rejection(listInbox(context(), settings, { cursor: "invalid" }))).toBeInstanceOf(
    ValidationError,
  );
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(
      inArray(
        entities.entityId,
        created.map((task) => task.entityId),
      ),
    );
  expect((await listInbox(context(), settings, {})).total).toBe(0);
});
