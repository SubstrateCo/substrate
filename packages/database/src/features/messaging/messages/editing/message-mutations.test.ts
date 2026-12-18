import { commit } from "../../../../core/effects";
import { RepositoryContext } from "../../../../core/repository-context";
import { workspaceContext } from "../../../../core/session/workspace";
import { AccessDeniedError, ConflictError } from "../../../../errors";
import { member, notifications, entityActivity, user } from "../../../../schema";
import { ownedAgent } from "../../../../testing/agent-work/agents";
import { setupDatabase } from "../../../../testing/database/database";
import { backendOf, untilBlockedBy } from "../../../../testing/locks";
import { createAcceptedMessagingService } from "../../../../testing/messaging";
import { recordQueries } from "../../../../testing/queries";
import { rejection } from "../../../../testing/rejection";
import { messageEntityReferences } from "../../../context/schema";
import { createContextService } from "../../../context/service";
import { messagingMessages } from "../../schema";
import { createMessagingRepository, createMessagingService } from "../../service";
import { mutateMessageAs } from "./message-mutations";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const notificationRows = () => f.db.select().from(notifications).orderBy(notifications.id);

for (const kind of ["channel", "dm"] as const)
  test(`deleting a ${kind} root also deletes other authors' replies without changing other threads`, async () => {
    await f.verifyEmails();
    const alice = f.messaging("alice");
    const bob = f.messaging("bob");
    const project = await f.forActor(f.alice).projects.create({ name: "Referenced work" });
    await f
      .forActor(f.alice)
      .permissions.grant({ entityId: project.entityId, actorEntityId: f.bob, level: "view" });
    const conversation = await alice.createConversation({
      kind,
      name: kind === "channel" ? "cascade" : undefined,
      emails: ["bob@example.com"],
    });
    const root = await alice.sendMessage(conversation.id, "root");
    const replyBody = `reply @[person:${f.alice}] @[project:${project.entityId}]`;
    const reply = await bob.sendMessage(conversation.id, replyBody, root.id);
    const sibling = await alice.sendMessage(conversation.id, "sibling", root.id);
    const otherRoot = await alice.sendMessage(conversation.id, "other root");
    const otherReply = await bob.sendMessage(conversation.id, "other reply", otherRoot.id);
    const retainedNotifications = (await notificationRows()).filter(
      (item) =>
        item.messageId === null ||
        item.messageId === otherRoot.id ||
        item.messageId === otherReply.id,
    );
    await alice.toggleReaction(reply.id, "👍");
    await alice.deleteMessage(sibling.id);
    expect(
      (await alice.listMessages(conversation.id, root.id)).find((item) => item.id === reply.id),
    ).toMatchObject({ body: replyBody, deletedAt: null });

    await alice.deleteMessage(root.id);

    expect(await alice.listMessages(conversation.id, root.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: reply.id,
          body: "",
          deletedAt: expect.any(Date),
          reactions: [],
        }),
        expect.objectContaining({ id: sibling.id, body: "", deletedAt: expect.any(Date) }),
      ]),
    );
    expect(
      (await alice.listMessages(conversation.id)).find((item) => item.id === otherRoot.id),
    ).toMatchObject({ body: "other root", deletedAt: null });
    expect(await alice.listMessages(conversation.id, otherRoot.id)).toMatchObject([
      { id: otherReply.id, body: "other reply", deletedAt: null },
    ]);
    expect(await alice.listReactions(reply.id)).toMatchObject({ items: [] });
    expect(await notificationRows()).toEqual(retainedNotifications);
    expect(await f.db.select().from(messageEntityReferences)).toEqual([]);
  });

test("a deletion racing an open reaction shows no reaction on the deleted message", async () => {
  await f.verifyEmails();
  const channel = await f
    .messaging("alice")
    .createConversation({ kind: "channel", name: "reacting" });
  const message = await f.messaging("alice").sendMessage(channel.id, "secret");
  const held = Promise.withResolvers<number>();
  const release = Promise.withResolvers<void>();
  const open = f.db.transaction(async (tx) => {
    await createMessagingService(tx, { userId: "bob", organizationId: f.orgA }).toggleReaction(
      message.id,
      "👍",
    );
    held.resolve(await backendOf(tx));
    await release.promise;
  });
  let deleting: Promise<{ id: string }> | undefined;
  try {
    const holder = await held.promise;
    deleting = f.messaging("alice").deleteMessage(message.id);
    await untilBlockedBy(holder, deleting);
  } finally {
    release.resolve();
    await Promise.all([open, deleting]);
  }
  expect((await f.messaging("alice").listMessages(channel.id))[0]).toMatchObject({
    id: message.id,
    body: "",
    deletedAt: expect.any(Date),
    reactions: [],
  });
  expect((await f.messaging("alice").listReactions(message.id)).items).toEqual([]);
  const context = createContextService(f.db, { userId: "alice", organizationId: f.orgA });
  expect((await context.messageTarget(channel.id, message.id)).message.reactions).toEqual([]);
});

test("an edit racing an open deletion cannot restore deleted message state", async () => {
  await f.verifyEmails();
  const channel = await f
    .messaging("alice")
    .createConversation({ kind: "channel", name: "deleting" });
  const message = await f.messaging("alice").sendMessage(channel.id, "secret");
  const held = Promise.withResolvers<number>();
  const release = Promise.withResolvers<void>();
  const open = f.db.transaction(async (tx) => {
    await createMessagingService(tx, { userId: "alice", organizationId: f.orgA }).deleteMessage(
      message.id,
    );
    held.resolve(await backendOf(tx));
    await release.promise;
  });
  let pending: Promise<Error> | undefined;
  try {
    const holder = await held.promise;
    pending = rejection(f.messaging("alice").editMessage(message.id, `restore @[person:${f.bob}]`));
    await untilBlockedBy(holder, pending);
  } finally {
    release.resolve();
    await open;
  }
  expect(await pending).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(messageEntityReferences)).toEqual([]);
  expect((await f.messaging("alice").listMessages(channel.id))[0]).toMatchObject({
    id: message.id,
    body: "",
    deletedAt: expect.any(Date),
  });
});

test("a concurrent edit and deletion never leave an edited deleted message", async () => {
  await f.verifyEmails();
  const channel = await f.messaging("alice").createConversation({ kind: "channel", name: "race" });
  for (let round = 0; round < 5; round++) {
    const message = await f.messaging("alice").sendMessage(channel.id, "original");
    const [, deleted] = await Promise.allSettled([
      f.messaging("alice").editMessage(message.id, `edited @[person:${f.bob}]`),
      f.messaging("alice").deleteMessage(message.id),
    ]);
    expect(deleted.status).toBe("fulfilled");
    const [stored] = await f.db
      .select()
      .from(messagingMessages)
      .where(eq(messagingMessages.id, message.id));
    expect(stored).toMatchObject({ body: "", deletedAt: expect.any(Date) });
    expect(
      await f.db
        .select()
        .from(messageEntityReferences)
        .where(eq(messageEntityReferences.messageId, message.id)),
    ).toEqual([]);
  }
});

test("only the current human author can edit or delete, even against organization admins", async () => {
  await f.verifyEmails();
  const channel = await f.messaging("bob").createConversation({ kind: "channel", name: "team" });
  const sent = await f.messaging("bob").sendMessage(channel.id, "original");
  expect(await rejection(f.messaging("alice").editMessage(sent.id, "admin edit"))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(f.messaging("alice").deleteMessage(sent.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  await f.messaging("bob").editMessage(sent.id, "revised");
  expect((await f.messaging("bob").listMessages(channel.id))[0]).toMatchObject({
    body: "revised",
    editedAt: expect.any(Date),
  });
  await f.messaging("bob").deleteMessage(sent.id);
  expect(await rejection(f.messaging("bob").editMessage(sent.id, "resurrect"))).toBeInstanceOf(
    AccessDeniedError,
  );
});

async function agentPublication(owner = "alice", members: string[] = []) {
  const agent = await ownedAgent(f, owner);
  const chat = f.messaging(owner);
  const channel = await chat.createConversation({
    kind: "channel",
    name: "agent",
    emails: members,
  });
  const automation = createAcceptedMessagingService(f.db, {
    userId: owner,
    organizationId: f.orgA,
    actorEntityId: agent.actorId,
  });
  const human = await chat.sendMessage(channel.id, "Human text");
  const published = await automation.sendMessage(channel.id, "Agent text", human.id);
  return { agent, channel, automation, human, published };
}

const threadMessage = async (
  userId: string,
  conversationId: string,
  threadId: string,
  id: string,
) =>
  (await f.messaging(userId).listMessages(conversationId, threadId)).find((item) => item.id === id);

test("agent scopes cannot mutate messages, but owners edit and delete their agent's publications", async () => {
  const { channel, automation, human, published } = await agentPublication();
  const chat = f.messaging("alice");
  expect(await rejection(automation.editMessage(published.id, "edit"))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(automation.deleteMessage(human.id))).toBeInstanceOf(AccessDeniedError);
  expect(await threadMessage("alice", channel.id, human.id, published.id)).toMatchObject({
    canModify: true,
  });

  await chat.editMessage(published.id, "owner edit");
  expect(await threadMessage("alice", channel.id, human.id, published.id)).toMatchObject({
    body: "owner edit",
    editedAt: expect.any(Date),
    canModify: true,
  });

  await chat.deleteMessage(published.id);
  expect(await threadMessage("alice", channel.id, human.id, published.id)).toMatchObject({
    body: "",
    deletedAt: expect.any(Date),
    canModify: false,
  });
});

test("people cannot edit or delete another owner's agent's publications", async () => {
  await f.verifyEmails();
  const { channel, human, published } = await agentPublication("alice", ["bob@example.com"]);
  const bob = f.messaging("bob");
  expect(await threadMessage("bob", channel.id, human.id, published.id)).toMatchObject({
    canModify: false,
  });
  expect(await rejection(bob.editMessage(published.id, "taken over"))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(bob.deleteMessage(published.id))).toBeInstanceOf(AccessDeniedError);
  expect(await threadMessage("alice", channel.id, human.id, published.id)).toMatchObject({
    body: "Agent text",
    editedAt: null,
    deletedAt: null,
  });
});

test("an agent cannot use its owner's rights over a sibling agent's publications", async () => {
  const { channel, human, published } = await agentPublication();
  const sibling = await ownedAgent(f, "alice", "Sibling");
  const scope = { userId: "alice", organizationId: f.orgA, actorEntityId: sibling.actorId };
  for (const body of ["rewritten", undefined])
    expect(
      await rejection(
        commit(f.db, (tx) =>
          mutateMessageAs(
            new RepositoryContext(tx, scope),
            scope,
            { entityId: sibling.actorId, type: "agent" },
            published.id,
            body,
          ),
        ),
      ),
    ).toBeInstanceOf(AccessDeniedError);
  expect(await threadMessage("alice", channel.id, human.id, published.id)).toMatchObject({
    body: "Agent text",
    deletedAt: null,
  });
});

test("host admins cannot change private membership; the resource owner removes members", async () => {
  await f.verifyEmails();
  await f.db
    .insert(user)
    .values({ id: "carol", name: "Carol", email: "carol@example.com", emailVerified: true });
  await f.db.insert(member).values({ id: "carol-a", userId: "carol", organizationId: f.orgA });
  const channel = await f.messaging("bob").createConversation({
    kind: "channel",
    name: "secret",
    private: true,
    emails: ["carol@example.com"],
  });
  const carol = (await f.messaging("alice").listManagedMembers(channel.id)).find(
    (person) => person.userId === "carol",
  )!;
  expect(await rejection(f.messaging("alice").listMessages(channel.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(f.messaging("alice").removeMember(channel.id, carol.actorId)),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await f.messaging("bob").removeMember(channel.id, carol.actorId)).toEqual({
    removed: true,
    accessRevoked: true,
  });
  expect(await rejection(f.messaging("carol").listMessages(channel.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(f.messaging("alice").listMessages(channel.id))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("edits replace only derived references and do not redeliver notifications", async () => {
  await f.verifyEmails();
  const project = await f.forActor(f.alice).projects.create({ name: "Plan" });
  const channel = await f
    .messaging("alice")
    .createConversation({ kind: "channel", name: "team", emails: ["bob@example.com"] });
  const other = await f.messaging("alice").createConversation({ kind: "channel", name: "other" });
  const sent = await f
    .messaging("alice")
    .sendMessage(
      channel.id,
      `@[person:${f.bob}] @[project:${project.entityId}] @[channel:${other.id}]`,
    );
  const context = createContextService(f.db, { userId: "alice", organizationId: f.orgA });
  await context.attach(sent.id, project.entityId);
  const before = await notificationRows();
  await f.messaging("alice").editMessage(sent.id, "revised");
  expect(await notificationRows()).toEqual(before);
  expect(await f.db.select().from(messageEntityReferences)).toMatchObject([
    { messageId: sent.id, purpose: "association" },
  ]);
  expect(
    await rejection(f.messaging("alice").editMessage(sent.id, `@[project:${crypto.randomUUID()}]`)),
  ).toBeInstanceOf(AccessDeniedError);
  expect((await f.messaging("alice").listMessages(channel.id))[0]!.body).toBe("revised");
});

test("an edit notifies only the people it newly mentions, never the editor", async () => {
  await f.verifyEmails();
  const chat = f.messaging("alice");
  const channel = await chat.createConversation({
    kind: "channel",
    name: "edits",
    emails: ["bob@example.com"],
  });
  const sent = await chat.sendMessage(channel.id, "hello");
  const mentions = async () =>
    (await notificationRows()).filter((row) => row.messageId === sent.id && row.kind === "mention");
  await chat.editMessage(sent.id, `hello @[person:${f.bob}]`);
  expect(await mentions()).toMatchObject([{ recipientActorEntityId: f.bob, readAt: null }]);
  await chat.editMessage(sent.id, `hello again @[person:${f.bob}]`);
  expect(await mentions()).toHaveLength(1);
  await chat.editMessage(sent.id, `hello @[person:${f.bob}] @[person:${f.alice}]`);
  expect((await mentions()).map((row) => row.recipientActorEntityId)).toEqual([f.bob]);
});

test("a mention added by editing a DM keeps the original message alert and adds its own alert", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const sent = await alice.sendMessage(dm.id, "Hello");
  const before = (await notificationRows()).filter((row) => row.messageId === sent.id);
  expect(before).toMatchObject([{ recipientActorEntityId: f.bob, kind: "message" }]);
  await alice.editMessage(sent.id, `Hello @[person:${f.bob}]`);
  const after = (await notificationRows()).filter((row) => row.messageId === sent.id);
  expect(after.find((row) => row.id === before[0]!.id)).toEqual(before[0]!);
  expect(after.map((row) => row.kind).sort()).toEqual(["mention", "message"]);
  expect(after.every((row) => row.recipientActorEntityId === f.bob)).toBe(true);
});

test("deleted roots and replies erase content, retain thread links and task provenance, and remove alerts", async () => {
  await f.verifyEmails();
  const project = await f.forActor(f.alice).projects.create({ name: "Plan" });
  const channel = await f
    .messaging("alice")
    .createConversation({ kind: "channel", name: "team", emails: ["bob@example.com"] });
  const root = await f
    .messaging("alice")
    .sendMessage(channel.id, `secret @[person:${f.bob}] @[project:${project.entityId}]`);
  const reply = await f.messaging("bob").sendMessage(channel.id, "reply secret", root.id);
  const context = createContextService(f.db, { userId: "alice", organizationId: f.orgA });
  const task = await context.createTaskFromMessage({
    requestId: crypto.randomUUID(),
    messageId: root.id,
    projectEntityId: project.entityId,
    title: "Follow up",
  });
  await f.messaging("alice").deleteMessage(root.id);
  expect(await f.db.select().from(messagingMessages)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: root.id, body: "", deletedAt: expect.any(Date) }),
      expect.objectContaining({
        id: reply.id,
        body: "",
        threadId: root.id,
        deletedAt: expect.any(Date),
      }),
    ]),
  );
  expect(await f.db.select().from(notifications)).toEqual([]);
  expect(await f.db.select().from(messageEntityReferences)).toMatchObject([
    { messageId: root.id, entityId: task.entityId, purpose: "source" },
  ]);
  expect(await f.db.select().from(entityActivity)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ messageId: root.id, action: "created_from_message" }),
    ]),
  );
  expect((await f.messaging("alice").listMessages(channel.id))[0]).toMatchObject({
    id: root.id,
    body: "",
    replyCount: 1,
  });
  expect((await f.messaging("alice").listMessages(channel.id, root.id))[0]).toMatchObject({
    id: reply.id,
    body: "",
  });
  expect(await rejection(f.messaging("alice").toggleReaction(root.id, "👍"))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("lost private membership blocks edits and deletion of old authored messages", async () => {
  await f.verifyEmails();
  const group = await f
    .messaging("alice")
    .createConversation({ kind: "group", emails: ["bob@example.com", "outside@example.com"] });
  const sent = await f.messaging("bob").sendMessage(group.id, "original");
  await f.messaging("alice").removeMember(group.id, f.bob);
  expect(await rejection(f.messaging("bob").editMessage(sent.id, "hidden edit"))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(f.messaging("bob").deleteMessage(sent.id))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("internal removal checks host management, target kind, owner, self, and current role", async () => {
  await f.verifyEmails();
  const group = await f
    .messaging("bob")
    .createConversation({ kind: "group", emails: ["alice@example.com", "outside@example.com"] });
  expect(await rejection(f.messaging("alice").removeMember(group.id, f.bob))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(f.messaging("alice").removeMember(group.id, f.alice))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(f.messaging("bob").removeMember(group.id, f.outsider))).toBeInstanceOf(
    AccessDeniedError,
  );
  await f.db.update(member).set({ role: "member" }).where(eq(member.userId, "alice"));
  expect(await rejection(f.messaging("alice").removeMember(group.id, f.bob))).toBeInstanceOf(
    AccessDeniedError,
  );
  await f.db.update(member).set({ role: "admin" }).where(eq(member.userId, "alice"));
  const secret = await f.messaging("bob").createConversation({
    kind: "channel",
    name: "secret",
    private: true,
    emails: ["alice@example.com"],
  });
  await f.messaging("bob").removeMember(secret.id, f.alice);
  expect(await rejection(f.messaging("alice").listMessages(secret.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  const dm = await f
    .messaging("alice")
    .createConversation({ kind: "dm", emails: ["bob@example.com"] });
  expect(await rejection(f.messaging("alice").removeMember(dm.id, f.bob))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("request-id retries after edits or deletion cannot restore old bodies", async () => {
  await f.verifyEmails();
  const chat = f.messaging("alice");
  const channel = await chat.createConversation({ kind: "channel", name: "retries" });
  const requestId = crypto.randomUUID();
  const sent = await chat.sendMessage(channel.id, "secret", undefined, requestId);
  await chat.editMessage(sent.id, "revised");
  expect(
    await rejection(chat.sendMessage(channel.id, "secret", undefined, requestId)),
  ).toBeInstanceOf(ConflictError);
  expect(
    await rejection(chat.sendMessage(channel.id, "revised", undefined, requestId)),
  ).toBeInstanceOf(ConflictError);
  await chat.deleteMessage(sent.id);
  expect(
    await rejection(chat.sendMessage(channel.id, "secret", undefined, requestId)),
  ).toBeInstanceOf(ConflictError);
  expect((await chat.listMessages(channel.id))[0]).toMatchObject({
    body: "",
    attachments: [],
    canModify: false,
  });
});

test("deleted sources cannot create or attach new work and message context hides references", async () => {
  await f.verifyEmails();
  const project = await f.forActor(f.alice).projects.create({ name: "Plan" });
  const chat = f.messaging("alice");
  const channel = await chat.createConversation({ kind: "channel", name: "sources" });
  const sent = await chat.sendMessage(channel.id, "source");
  const context = createContextService(f.db, { userId: "alice", organizationId: f.orgA });
  await context.attach(sent.id, project.entityId);
  await chat.deleteMessage(sent.id);
  expect(await context.messagePage([sent.id])).toMatchObject([
    { messageId: sent.id, links: [], people: [], messaging: [] },
  ]);
  expect((await context.messagePage([sent.id]))[0]!.links).toEqual([]);
  expect(await rejection(context.attach(sent.id, project.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(
      context.createTaskFromMessage({
        requestId: crypto.randomUUID(),
        messageId: sent.id,
        projectEntityId: project.entityId,
        title: "No new work",
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("deleted roots and their replies disappear from indexed and empty-query search", async () => {
  await f.verifyEmails();
  const chat = f.messaging("alice");
  const channel = await chat.createConversation({ kind: "channel", name: "search" });
  const root = await chat.sendMessage(channel.id, "uniquedeletedsecret");
  const reply = await chat.sendMessage(channel.id, "livingreply", root.id);
  const context = createContextService(f.db, { userId: "alice", organizationId: f.orgA });
  await chat.deleteMessage(root.id);
  for (const query of ["", "uniquedeletedsecret", "livingreply"])
    expect((await context.search({ kind: "message", query })).map((item) => item.id)).toEqual([]);
  expect((await context.messageTarget(channel.id, reply.id)).root).toMatchObject({
    id: root.id,
    body: "",
    deletedAt: expect.any(Date),
  });
});

test("public channel removal ends participation but honestly retains public read and rejoin", async () => {
  await f.verifyEmails();
  const channel = await f
    .messaging("alice")
    .createConversation({ kind: "channel", name: "public", emails: ["bob@example.com"] });
  await f.messaging("alice").sendMessage(channel.id, "public words");
  expect(await f.messaging("alice").removeMember(channel.id, f.bob)).toEqual({
    removed: true,
    accessRevoked: false,
  });
  expect((await f.messaging("bob").listConversations())[0]).toMatchObject({ joined: false });
  expect((await f.messaging("bob").listMessages(channel.id))[0]!.body).toBe("public words");
  await f.messaging("bob").joinConversation(channel.id);
  expect((await f.messaging("bob").listConversations())[0]).toMatchObject({ joined: true });
});

test("an edit that drops a mention clears it and hints its record in four queries", async () => {
  await f.verifyEmails();
  const project = await f.forActor(f.alice).projects.create({ name: "Mentioned" });
  const channel = await f.messaging("alice").createConversation({ kind: "channel", name: "edits" });
  const sent = await f
    .messaging("alice")
    .sendMessage(channel.id, `see @[project:${project.entityId}]`);
  const scope = { userId: "alice", organizationId: f.orgA };
  const workspace = await workspaceContext(f.db, scope);
  const recorded = recordQueries();
  const { hints } = await commit(recorded.db, (tx) =>
    createMessagingRepository(tx, scope, workspace).editMessage(sent.id, "plain"),
  );
  expect(recorded.queries.length).toBeLessThanOrEqual(4);
  expect(
    await f.db
      .select()
      .from(messageEntityReferences)
      .where(eq(messageEntityReferences.messageId, sent.id)),
  ).toEqual([]);
  expect(hints).toContainEqual(
    expect.objectContaining({ domain: "records", entityId: project.entityId }),
  );
});
