import { setupDatabase } from "../../testing/database/database";
import { messagingParticipants } from "../messaging/schema";
import { notifications } from "./schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("ordinary DM and group messages notify other live people, not the sender or public channels", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  for (const kind of ["dm", "group"] as const) {
    const emails =
      kind === "group" ? ["bob@example.com", "outside@example.com"] : ["bob@example.com"];
    const conversation = await alice.createConversation({ kind, emails });
    const sent = await alice.sendMessage(conversation.id, "hello");
    const notices = await f.db
      .select()
      .from(notifications)
      .where(eq(notifications.messageId, sent.id));
    expect(notices.map((row) => `${row.recipientActorEntityId}:${row.kind}`).sort()).toEqual(
      (kind === "group" ? [f.bob, f.outsider] : [f.bob]).map((id) => `${id}:message`).sort(),
    );
    const mention = await alice.sendMessage(conversation.id, `@[person:${f.bob}]`);
    expect(
      (await f.db.select().from(notifications).where(eq(notifications.messageId, mention.id)))
        .filter((row) => row.recipientActorEntityId === f.bob)
        .map((row) => row.kind),
    ).toEqual(["mention"]);
    await f.db
      .update(messagingParticipants)
      .set({ leftAt: new Date() })
      .where(eq(messagingParticipants.actorEntityId, f.bob));
    const afterLeave = await alice.sendMessage(conversation.id, "after leaving");
    expect(
      (
        await f.db.select().from(notifications).where(eq(notifications.messageId, afterLeave.id))
      ).filter(
        (row) => row.recipientActorEntityId === f.bob || row.recipientActorEntityId === f.alice,
      ),
    ).toEqual([]);
  }
  const channel = await alice.createConversation({
    kind: "channel",
    name: "public",
    private: false,
  });
  await f.messaging("bob").joinConversation(channel.id);
  const sent = await alice.sendMessage(channel.id, "not an alert");
  expect(
    await f.db.select().from(notifications).where(eq(notifications.messageId, sent.id)),
  ).toEqual([]);
});

test("a thread reply notifies live members mentioned in the thread, as unread counts follow it", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const channel = await alice.createConversation({
    kind: "channel",
    name: "followers",
    emails: ["bob@example.com", "outside@example.com"],
  });
  const root = await alice.sendMessage(channel.id, `@[person:${f.bob}] please look`);
  const reply = await f.messaging("outsider", f.orgB).sendMessage(channel.id, "looked", root.id);
  expect(
    (await f.db.select().from(notifications).where(eq(notifications.messageId, reply.id)))
      .map((row) => `${row.recipientActorEntityId}:${row.kind}`)
      .sort(),
  ).toEqual([`${f.alice}:reply`, `${f.bob}:reply`].sort());
  expect(
    (await f.messaging("bob").unreadCounts()).find((row) => row.conversationId === channel.id)
      ?.unreadReplyThreadIds,
  ).toEqual([root.id]);
});

const noticesOf = async (messageId: string) =>
  (await f.db.select().from(notifications).where(eq(notifications.messageId, messageId)))
    .map((row) => `${row.recipientActorEntityId}:${row.kind}`)
    .sort();

test("a member who unfollowed a thread gets no replies from it, even after writing again, but still gets mentions", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const channel = await alice.createConversation({
    kind: "channel",
    name: "unfollowed",
    emails: ["bob@example.com"],
  });
  const root = await alice.sendMessage(channel.id, "plan");
  await bob.sendMessage(channel.id, "my view", root.id);
  await bob.setThreadFollowing(channel.id, root.id, false);
  await bob.sendMessage(channel.id, "one more thing", root.id);
  const reply = await alice.sendMessage(channel.id, "noted", root.id);
  expect(await noticesOf(reply.id)).toEqual([]);
  const mention = await alice.sendMessage(channel.id, `@[person:${f.bob}] decide?`, root.id);
  expect(await noticesOf(mention.id)).toEqual([`${f.bob}:mention`]);
});

test("a member who follows a thread they never wrote in gets its replies", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const channel = await alice.createConversation({
    kind: "channel",
    name: "followed",
    emails: ["bob@example.com"],
  });
  const root = await alice.sendMessage(channel.id, "plan");
  const before = await alice.sendMessage(channel.id, "detail", root.id);
  expect(await noticesOf(before.id)).toEqual([]);
  await f.messaging("bob").setThreadFollowing(channel.id, root.id, true);
  const reply = await alice.sendMessage(channel.id, "another detail", root.id);
  expect(await noticesOf(reply.id)).toEqual([`${f.bob}:reply`]);
});

test("a direct message thread notifies its members as replies until they unfollow it", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const root = await alice.sendMessage(dm.id, "topic");
  const reply = await alice.sendMessage(dm.id, "detail", root.id);
  expect(await noticesOf(reply.id)).toEqual([`${f.bob}:reply`]);
  await f.messaging("bob").setThreadFollowing(dm.id, root.id, false);
  const after = await alice.sendMessage(dm.id, "more detail", root.id);
  expect(await noticesOf(after.id)).toEqual([]);
});
