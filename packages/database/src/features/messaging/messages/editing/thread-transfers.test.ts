import { realtimeKeys } from "@substrate/contracts/realtime";

import { commit } from "../../../../core/effects";
import { storedFiles } from "../../../../core/storage/schema";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../../errors";
import { entityActivity, meetingCalls } from "../../../../schema";
import { setupDatabase } from "../../../../testing/database/database";
import { backendOf, untilBlockedBy } from "../../../../testing/locks";
import { rejection } from "../../../../testing/rejection";
import { messageEntityReferences } from "../../../context/schema";
import { createContextService } from "../../../context/service";
import { threadRootError } from "../../access";
import { messagingThreadReadPositions } from "../../read-state/read-state.schema";
import { messagingMessages, messagingParticipants } from "../../schema";
import { createMessagingService } from "../../service";
import { messagingConnections } from "../../sharing.schema";
import { messagingThreadFollowers } from "../../threads/following.schema";
import { expect, test } from "bun:test";
import { and, eq, inArray } from "drizzle-orm";

const f = setupDatabase();
const chat = f.messaging;

async function uploaded() {
  const id = crypto.randomUUID();
  await f.db.insert(storedFiles).values({
    id,
    organizationId: f.orgA,
    uploadedBy: "alice",
    purpose: "file",
    filename: "brief.txt",
    contentType: "text/plain",
    size: 5,
    sha256: "abc",
    objectKey: `test/${id}`,
  });
  return id;
}

/** A public channel with a thread by Alice and Bob, and a private channel only Alice reads. */
async function channels() {
  await f.verifyEmails();
  const source = await chat("alice").createConversation({ kind: "channel", name: "launch" });
  const destination = await chat("alice").createConversation({
    kind: "channel",
    name: "planning",
    private: true,
  });
  const root = await chat("alice").sendMessage(source.id, "Pricing for tier 2?");
  const reply = await chat("bob").sendMessage(source.id, "Tier 2 stays at $20", root.id);
  return { source, destination, root, reply };
}

const placeOf = async (ids: string[]) =>
  Object.fromEntries(
    (
      await f.db
        .select({ id: messagingMessages.id, conversationId: messagingMessages.conversationId })
        .from(messagingMessages)
        .where(inArray(messagingMessages.id, ids))
    ).map((row) => [row.id, row.conversationId]),
  );

test("a moved thread keeps its replies, authors, times, reactions, files, settled state and record history", async () => {
  const { source, root, reply } = await channels();
  const destination = await chat("alice").createConversation({ kind: "channel", name: "pricing" });
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Launch" });
  const mentioned = await repos.tasks.create({ projectEntityId: project.entityId, title: "Price" });
  const files = await chat("alice").sendMessage(
    source.id,
    `Brief for @[task:${mentioned.entityId}]`,
    root.id,
    undefined,
    [await uploaded()],
  );
  await chat("bob").toggleReaction(root.id, "👍");
  await chat("alice").toggleReaction(reply.id, "🎉");
  const followUp = await createContextService(f.db, {
    userId: "alice",
    organizationId: f.orgA,
  }).createTaskFromMessage({
    requestId: crypto.randomUUID(),
    messageId: root.id,
    projectEntityId: project.entityId,
    title: "Follow up",
  });
  await chat("alice").settleMessage(root.id);
  const timeline = async (conversationId: string) => ({
    roots: (await chat("alice").listMessages(conversationId)).filter((row) => row.id === root.id),
    replies: await chat("alice").listMessages(conversationId, root.id),
  });
  const before = await timeline(source.id);

  expect(await chat("alice").moveThread(root.id, destination.id)).toEqual({
    conversationId: destination.id,
    threadId: null,
    messageIds: [root.id],
  });

  const expected = JSON.parse(JSON.stringify(before).replaceAll(source.id, destination.id));
  expect(JSON.parse(JSON.stringify(await timeline(destination.id)))).toEqual(expected);
  expect(before.replies.map((row) => row.id)).toEqual([reply.id, files.id]);
  expect((await chat("alice").listMessages(source.id)).map((row) => row.id)).not.toContain(root.id);
  expect(await rejection(chat("alice").listMessages(source.id, root.id))).toBeInstanceOf(
    ValidationError,
  );
  expect(
    await f.db
      .select({ conversationId: messageEntityReferences.conversationId })
      .from(messageEntityReferences)
      .where(eq(messageEntityReferences.messageId, files.id)),
  ).toEqual([{ conversationId: destination.id }]);
  expect(
    await f.db
      .select({
        conversationId: entityActivity.conversationId,
        messageId: entityActivity.messageId,
      })
      .from(entityActivity)
      .where(
        and(
          eq(entityActivity.entityId, followUp.entityId),
          eq(entityActivity.action, "created_from_message"),
        ),
      ),
  ).toEqual([{ conversationId: destination.id, messageId: root.id }]);
});

test("people outside a private destination stay authors there but cannot read it or keep its thread state", async () => {
  const { source, destination, root, reply } = await channels();
  await chat("bob").setThreadFollowing(source.id, root.id, true);
  await chat("alice").setThreadFollowing(source.id, root.id, true);
  await f.db
    .insert(messagingThreadReadPositions)
    .values(
      [f.alice, f.bob].map((actorEntityId) => ({
        conversationId: source.id,
        threadId: root.id,
        organizationId: f.orgA,
        actorEntityId,
        messageId: reply.id,
        messageCreatedAt: reply.createdAt,
      })),
    )
    .onConflictDoNothing();

  const { hints } = await commit(f.db, (tx) =>
    createMessagingService(tx, { userId: "alice", organizationId: f.orgA }).moveThread(
      root.id,
      destination.id,
    ),
  );
  expect(hints).toContainEqual({
    audience: realtimeKeys.conversation(destination.id),
    domain: "messaging",
  });

  const [bobInDestination] = await f.db
    .select()
    .from(messagingParticipants)
    .where(
      and(
        eq(messagingParticipants.conversationId, destination.id),
        eq(messagingParticipants.actorEntityId, f.bob),
      ),
    );
  expect(bobInDestination?.leftAt).toBeInstanceOf(Date);
  expect(await rejection(chat("bob").listMessages(destination.id, root.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect((await chat("alice").listMessages(destination.id, root.id))[0]).toMatchObject({
    id: reply.id,
    authorName: "Bob",
  });
  for (const table of [messagingThreadFollowers, messagingThreadReadPositions])
    expect(
      await f.db
        .select({ actorEntityId: table.actorEntityId, conversationId: table.conversationId })
        .from(table)
        .where(eq(table.threadId, root.id)),
    ).toEqual([{ actorEntityId: f.alice, conversationId: destination.id }]);
});

test("a thread moves only between unshared channels of the workspace that the mover can post in", async () => {
  const { source, destination, root, reply } = await channels();
  const group = await chat("alice").createConversation({
    kind: "group",
    emails: ["bob@example.com", "outside@example.com"],
  });
  const shared = await chat("alice").createConversation({
    kind: "channel",
    name: "partners",
    emails: ["outside@example.com"],
  });
  const refused = async (move: Promise<unknown>, text: string) => {
    const error = await rejection(move);
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.message).toContain(text);
  };
  await refused(chat("alice").moveThread(reply.id, destination.id), "Only top-level messages");
  await refused(chat("alice").moveThread(root.id, source.id), "already in that channel");
  await refused(chat("alice").moveThread(root.id, group.id), "only from one channel to another");
  await refused(chat("alice").moveThread(root.id, shared.id), "#partners is shared");
  const partnerThread = await chat("alice").sendMessage(shared.id, "Partner question");
  await refused(chat("alice").moveThread(partnerThread.id, destination.id), "#partners is shared");
  expect(await rejection(chat("bob").moveThread(root.id, destination.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(chat("alice", f.orgA, crypto.randomUUID()).moveThread(root.id, destination.id)),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await placeOf([root.id, reply.id])).toEqual({
    [root.id]: source.id,
    [reply.id]: source.id,
  });
});

test("a thread with a partner's message from an ended share, or with a call, stays where it is", async () => {
  const { source, destination, root } = await channels();
  const formerlyShared = await chat("alice").createConversation({
    kind: "channel",
    name: "former-partners",
    emails: ["outside@example.com"],
  });
  const asked = await chat("alice").sendMessage(formerlyShared.id, "Can you confirm?");
  await chat("outsider", f.orgB).sendMessage(formerlyShared.id, "Confirmed", asked.id);
  await f.db
    .update(messagingConnections)
    .set({ disconnectedAt: new Date() })
    .where(eq(messagingConnections.conversationId, formerlyShared.id));
  const partner = await rejection(chat("alice").moveThread(asked.id, destination.id));
  expect(partner).toBeInstanceOf(ValidationError);
  expect(partner.message).toContain("another organization");

  const call = await chat("alice").sendMessage(source.id, "Call notes", root.id);
  await f.db.insert(meetingCalls).values({
    organizationId: f.orgA,
    conversationId: source.id,
    messageId: call.id,
    threadId: root.id,
    hostActorEntityId: f.alice,
    hostOrganizationId: f.orgA,
  });
  const called = await rejection(chat("alice").moveThread(root.id, destination.id));
  expect(called).toBeInstanceOf(ValidationError);
  expect(called.message).toContain("A call took place");
  expect(await placeOf([asked.id, root.id])).toEqual({
    [asked.id]: formerlyShared.id,
    [root.id]: source.id,
  });
});

test("a reply sent while its thread moves never splits the thread", async () => {
  await f.verifyEmails();
  const source = await chat("alice").createConversation({ kind: "channel", name: "launch" });
  for (let round = 0; round < 5; round++) {
    const destination = await chat("alice").createConversation({
      kind: "channel",
      name: `planning-${round}`,
    });
    const root = await chat("alice").sendMessage(source.id, `Thread ${round}`);
    const [moved, replied] = await Promise.allSettled([
      chat("alice").moveThread(root.id, destination.id),
      chat("bob").sendMessage(source.id, "Late reply", root.id),
    ]);
    if (replied.status === "rejected") {
      expect(replied.reason).toBeInstanceOf(ValidationError);
      expect(replied.reason).toHaveProperty("message", threadRootError);
      expect(moved.status).toBe("fulfilled");
    } else {
      if (moved.status === "rejected") expect(moved.reason).toBeInstanceOf(ConflictError);
      const places = await placeOf([root.id, replied.value.id]);
      expect(places[replied.value.id]).toBe(places[root.id]!);
      expect(places[root.id]).toBe(moved.status === "fulfilled" ? destination.id : source.id);
    }
  }
});

test("two people moving one thread at once leave it whole in one channel", async () => {
  const { source, root, reply } = await channels();
  const first = await chat("alice").createConversation({ kind: "channel", name: "first" });
  const second = await chat("bob").createConversation({ kind: "channel", name: "second" });
  const results = await Promise.allSettled([
    chat("alice").moveThread(root.id, first.id),
    chat("bob").moveThread(root.id, second.id),
  ]);
  expect(results.some((result) => result.status === "fulfilled")).toBe(true);
  for (const result of results)
    if (result.status === "rejected")
      expect(
        result.reason instanceof ConflictError || result.reason instanceof ValidationError,
      ).toBe(true);
  const places = await placeOf([root.id, reply.id]);
  expect([first.id, second.id]).toContain(places[root.id]!);
  expect(places[reply.id]).toBe(places[root.id]!);
  expect(places[root.id]).not.toBe(source.id);
});

test("a destination membership change committed after planning rejects the move without relocating its thread", async () => {
  const { source, destination, root, reply } = await channels();
  const held = Promise.withResolvers<number>();
  const release = Promise.withResolvers<void>();
  const changing = f.db.transaction(async (tx) => {
    await createMessagingService(tx, { userId: "alice", organizationId: f.orgA }).addMembers(
      destination.id,
      ["bob@example.com"],
    );
    held.resolve(await backendOf(tx));
    await release.promise;
  });
  let moved: Promise<Error> | undefined;
  try {
    const holder = await held.promise;
    moved = rejection(chat("alice").moveThread(root.id, destination.id));
    await untilBlockedBy(holder, moved);
  } finally {
    release.resolve();
    await changing;
  }
  expect(await moved).toBeInstanceOf(ConflictError);
  expect(await placeOf([root.id, reply.id])).toEqual({
    [root.id]: source.id,
    [reply.id]: source.id,
  });
  expect(await chat("alice").listMessages(destination.id)).toEqual([]);
});
