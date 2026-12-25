import { ValidationError } from "../../errors";
import { mcpFixture } from "../../testing/agent-work/mcp";
import { dmTurn } from "../../testing/agent-work/turns";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { notifications } from "../notifications/schema";
import { createFeedService } from "../notifications/service";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function tools() {
  await f.verifyEmails();
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const list = (input: Parameters<typeof fixture.call>[1] = {}) =>
    fixture.call("list_notifications", input, turn);
  return { ...fixture, list };
}

test("the agent reads what its owner has not seen, without marking it read", async () => {
  const { bob, list, owner } = await tools();
  const dm = await bob.createConversation({ kind: "dm", emails: ["alice@example.com"] });
  const mention = await bob.sendMessage(dm.id, `@[person:${f.alice}] can you review the quote?`);

  const unseen = await list();
  expect(unseen.items).toMatchObject([
    {
      kind: "mention",
      read: false,
      conversationId: dm.id,
      messageId: mention.id,
      agentCanOpen: true,
    },
  ]);
  expect(unseen.items[0]!.excerpt).toContain("review the quote");
  const stored = await f.db
    .select({ readAt: notifications.readAt })
    .from(notifications)
    .where(eq(notifications.messageId, mention.id));
  expect(stored.length).toBeGreaterThan(0);
  expect(stored.every((row) => row.readAt === null)).toBe(true);

  await createFeedService(f.db, owner).markAllRead();
  expect((await list()).items).toEqual([]);
  expect((await list({ unreadOnly: false })).items).toMatchObject([
    { messageId: mention.id, read: true },
  ]);
});

test("the agent never sees the notifications sent to its own actor as its owner's", async () => {
  const { bob, agent, list } = await tools();
  const dm = await bob.createConversation({ kind: "dm", emails: ["alice@example.com"] });
  const sent = await bob.sendMessage(dm.id, "for the agent");
  await f.db.delete(notifications).where(eq(notifications.messageId, sent.id));
  await f.db.insert(notifications).values({
    organizationId: f.orgA,
    recipientActorEntityId: agent.actorId,
    kind: "message",
    eventKey: crypto.randomUUID(),
    messageId: sent.id,
    groupKey: `thread:${sent.id}`,
  });
  expect((await list({ unreadOnly: false })).items).toEqual([]);
});

test("record updates, which the tool does not name, stay out of the owner's notifications", async () => {
  const { list } = await tools();
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Ship" });
  await f.db.insert(notifications).values({
    organizationId: f.orgA,
    recipientActorEntityId: f.alice,
    kind: "update",
    eventKey: crypto.randomUUID(),
    entityId: task.entityId,
    groupKey: `entity:${task.entityId}`,
  });
  expect((await list({ unreadOnly: false })).items).toEqual([]);
});

test("a cursor that is not a nextCursor is refused with what to pass instead", async () => {
  const { list } = await tools();
  const error = await rejection(list({ cursor: "page-2" }));
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toContain("Pass nextCursor");
});
