import { RepositoryContext } from "../../../core/repository-context";
import { contextConversation } from "../../../testing/context";
import { setupDatabase } from "../../../testing/database/database";
import { activityPage, listActivity } from "../../activity/activity";
import { entityActivity } from "../../activity/schema";
import { expect, test } from "bun:test";
import { and, eq, inArray } from "drizzle-orm";

const f = setupDatabase();
const discussionActions = ["discussion_linked", "discussion_unlinked"] as const;
const discussionEvents = (entityId: string) =>
  f.db
    .select()
    .from(entityActivity)
    .where(
      and(
        eq(entityActivity.entityId, entityId),
        inArray(entityActivity.action, [...discussionActions]),
      ),
    );

test("association retries record one link and unlink event that shows its message only to its readers", async () => {
  const { repos, reply } = await contextConversation(f);
  const contact = await repos.contacts.create({ displayName: "Customer" });
  const attached = await f.context().attach(reply.id, contact.entityId);
  const attachedAgain = await f.context().attach(reply.id, contact.entityId);
  expect(attached).toBe(true);
  expect(attachedAgain).toBe(false);
  expect((await discussionEvents(contact.entityId)).map((event) => event.action)).toEqual([
    "discussion_linked",
  ]);
  expect((await f.context("bob").related(contact.entityId)).messages!.items).toEqual([]);
  const detached = await f.context().detach(reply.id, contact.entityId);
  const detachedAgain = await f.context().detach(reply.id, contact.entityId);
  expect(detached).toBe(true);
  expect(detachedAgain).toBe(false);

  const events = await discussionEvents(contact.entityId);
  expect(events.map((event) => event.action).sort()).toEqual([...discussionActions].sort());
  for (const event of events) {
    expect(event.actorEntityId).toBe(f.alice);
    expect(event.relatedEntityId).toBeNull();
    expect(event.changedFields).toEqual([]);
    expect(event.messageId).toBe(reply.id);
  }
  const page = async (actorEntityId: string, userId: string) =>
    activityPage(
      await listActivity(
        new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId, userId }),
        contact.entityId,
      ),
    ).items.filter((event) => discussionActions.some((action) => action === event.action));
  // Bob cannot read the private conversation, so its events stay hidden from him.
  expect(await page(f.bob, "bob")).toEqual([]);
  const visible = await page(f.alice, "alice");
  expect(visible).toHaveLength(2);
  for (const event of visible)
    expect(event).toMatchObject({
      entityId: contact.entityId,
      changedFields: [],
      actor: { type: "human", displayName: "Alice" },
      source: { messageId: reply.id },
    });
});

test("an association creator can still unlink after their target access is reduced to view", async () => {
  const { chat, conversation, reply, repos } = await contextConversation(f);
  // Deals are shared through grants, so their access can be reduced.
  const buyer = await repos.contacts.create({ displayName: "Buyer" });
  const [stage] = await repos.crm.ensurePipeline();
  const account = await repos.crm.createDeal({
    title: "Customer",
    contactEntityIds: [buyer.entityId],
    stageId: stage!.id,
  });
  await chat.addMembers(conversation.id, ["bob@example.com"]);
  await repos.permissions.grant({
    entityId: account.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });
  await f.context("bob").attach(reply.id, account.entityId);
  await repos.permissions.grant({
    entityId: account.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  expect(await f.context("bob").detach(reply.id, account.entityId)).toBe(true);
  const events = await discussionEvents(account.entityId);
  expect(events.map((event) => event.action).sort()).toEqual([...discussionActions].sort());
  expect(events.every((event) => event.actorEntityId === f.bob)).toBe(true);
});

test("task and interaction associations record activity on themselves, not on their parents", async () => {
  const { repos, project, reply, chat, conversation } = await contextConversation(f);
  const contact = await repos.contacts.create({ displayName: "Customer" });
  const interaction = await repos.contactInteractions.createInteraction({
    participants: [contact.entityId],
    kind: "call",
    occurredAt: new Date(),
    summary: "Call summary",
  });
  const task = await repos.tasks.create({ projectEntityId: project.entityId, title: "Follow up" });
  for (const id of [task.entityId, interaction.entityId]) {
    await f.context().attach(reply.id, id);
    await f.context().detach(reply.id, id);
  }
  await f.context().createTaskFromMessage({
    requestId: crypto.randomUUID(),
    messageId: reply.id,
    projectEntityId: project.entityId,
    title: "Source task",
  });
  await chat.sendMessage(conversation.id, `Please review @[task:${task.entityId}]`);
  expect(
    (
      await f.db
        .select()
        .from(entityActivity)
        .where(inArray(entityActivity.action, [...discussionActions]))
    )
      .map((event) => event.entityId)
      .sort(),
  ).toEqual([task.entityId, task.entityId, interaction.entityId, interaction.entityId].sort());
  expect(await discussionEvents(contact.entityId)).toEqual([]);
  expect(await discussionEvents(project.entityId)).toEqual([]);
});
