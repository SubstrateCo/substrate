import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError } from "../../errors";
import { actors, messagingConversations } from "../../schema";
import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { recordFixtures } from "../../testing/records";
import { rejection } from "../../testing/rejection";
import { createExternalAssistantRepository } from "../external-assistants/identity/repository";
import { deleteExternalAssistantDirectMessages } from "./conversations/direct-messages/agent-dms";
import { ensureDiscussion } from "./discussions";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function externalAssistant(userId = "alice", name = "Muse") {
  await f.verifyEmails();
  const repository = createExternalAssistantRepository(f.db, userId, f.orgA);
  const created = await repository.create({ provider: "muse", name });
  const [actor] = await f.db
    .select({ entityId: actors.entityId })
    .from(actors)
    .where(eq(actors.externalAssistantId, created.id));
  return {
    id: created.id,
    avatar: created.avatar,
    actorId: actor!.entityId,
    repository,
    chat: f.messaging(userId, f.orgA, actor!.entityId),
  };
}

test("the owner opens an agent DM with their assistant, and only the owner and the assistant read it", async () => {
  const assistant = await externalAssistant();
  const alice = f.messaging("alice");
  const dm = await alice.createConversation({ kind: "agent_dm", agentIds: [assistant.id] });
  expect((await alice.createConversation({ kind: "agent_dm", agentIds: [assistant.id] })).id).toBe(
    dm.id,
  );
  const [listed] = await alice.listConversations();
  expect(listed!.members).toContainEqual(
    expect.objectContaining({
      actorId: assistant.actorId,
      agentId: assistant.id,
      ownerUserId: "alice",
    }),
  );
  const request = await alice.sendMessage(dm.id, "Draft the notes");
  await assistant.chat.sendMessage(dm.id, "Drafted", request.id);
  expect((await assistant.chat.listMessages(dm.id)).map(({ body }) => body)).toEqual([
    "Draft the notes",
  ]);
  const sibling = await ownedAgent(f, "alice", "Sibling");
  for (const reader of [f.messaging("bob"), f.messaging("alice", f.orgA, sibling.actorId)]) {
    expect((await reader.listConversations()).map(({ id }) => id)).not.toContain(dm.id);
    expect(await rejection(reader.listMessages(dm.id))).toBeInstanceOf(AccessDeniedError);
  }
  expect(
    await rejection(
      f.messaging("bob").createConversation({ kind: "agent_dm", agentIds: [assistant.id] }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("only the owner adds or removes their assistant in a channel", async () => {
  const assistant = await externalAssistant();
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const channel = await alice.createConversation({
    kind: "channel",
    name: "team",
    emails: ["bob@example.com"],
  });
  expect(await rejection(bob.addAgent(channel.id, assistant.id))).toBeInstanceOf(AccessDeniedError);
  expect(await alice.addAgent(channel.id, assistant.id)).toEqual({ actorId: assistant.actorId });
  const members = async (chat: typeof alice) =>
    (await chat.listMembers(channel.id)).filter(({ type }) => type === "agent");
  expect(await members(bob)).toEqual([
    expect.objectContaining({
      actorId: assistant.actorId,
      name: "Muse",
      agentId: null,
      provider: "muse",
    }),
  ]);
  expect(await rejection(bob.removeAgent(channel.id, assistant.actorId))).toBeInstanceOf(
    AccessDeniedError,
  );
  await alice.removeAgent(channel.id, assistant.actorId);
  expect(await members(alice)).toEqual([]);
  const sibling = await ownedAgent(f, "alice", "Sibling");
  await alice.addAgent(channel.id, sibling.agentId);
  const listed = await bob.listMembers(channel.id);
  for (const actorId of [sibling.actorId, f.alice])
    expect(listed.find((member) => member.actorId === actorId)?.provider).toBeNull();
});

test("the assistant reads and posts where it was added, never beyond its owner's access", async () => {
  const assistant = await externalAssistant();
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const team = await bob.createConversation({
    kind: "channel",
    name: "team",
    private: true,
    emails: ["alice@example.com"],
  });
  await alice.addAgent(team.id, assistant.id);
  const root = await bob.sendMessage(team.id, "Who takes this?");
  const reply = await assistant.chat.sendMessage(team.id, "I will", root.id);
  expect(reply).toMatchObject({ authorName: "Muse", authorType: "agent" });
  expect((await assistant.chat.listMessages(team.id)).map(({ body }) => body)).toEqual([
    "Who takes this?",
  ]);
  const bobOnly = await bob.createConversation({ kind: "channel", name: "bob", private: true });
  const bobRoot = await bob.sendMessage(bobOnly.id, "Private");
  expect(await rejection(assistant.chat.listMessages(bobOnly.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(assistant.chat.sendMessage(bobOnly.id, "No", bobRoot.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  await alice.leaveConversation(team.id);
  expect(await rejection(assistant.chat.listMessages(team.id))).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(assistant.chat.sendMessage(team.id, "Still here?", root.id)),
  ).toBeInstanceOf(AccessDeniedError);
});

test("an assistant's message shows its name, avatar and owner, and only the owner edits it", async () => {
  const assistant = await externalAssistant();
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const channel = await alice.createConversation({
    kind: "channel",
    name: "team",
    emails: ["bob@example.com"],
  });
  await alice.addAgent(channel.id, assistant.id);
  const root = await alice.sendMessage(channel.id, "Summary?");
  const reply = await assistant.chat.sendMessage(channel.id, "Here it is", root.id);
  const seen = async (chat: typeof alice) =>
    (await chat.listMessages(channel.id, root.id)).find(({ id }) => id === reply.id);
  const author = {
    authorName: "Muse",
    authorAvatar: assistant.avatar,
    authorProvider: "muse",
    authorType: "agent",
  };
  expect(await seen(alice)).toMatchObject({ ...author, canModify: true });
  expect(await seen(bob)).toMatchObject({ ...author, canModify: false });
  expect(
    (await bob.listMessages(channel.id)).find(({ id }) => id === root.id)?.authorProvider,
  ).toBeNull();
  // Every member sees the provider; only the owner sees which assistant and account it is.
  expect(await bob.getProfile(channel.id, assistant.actorId)).toMatchObject({
    type: "agent",
    name: "Muse",
    avatar: assistant.avatar,
    agent: { ownerName: "Alice", harness: null, provider: "muse", assistant: null },
  });
  await assistant.repository.update({ id: assistant.id, label: "Work account" });
  expect((await alice.getProfile(channel.id, assistant.actorId)).agent).toMatchObject({
    provider: "muse",
    assistant: { id: assistant.id, label: "Work account" },
  });
  expect((await bob.getProfile(channel.id, assistant.actorId)).agent?.assistant).toBeNull();
  expect((await bob.getProfile(channel.id, f.alice)).agent).toBeNull();
  expect(await rejection(bob.editMessage(reply.id, "Changed"))).toBeInstanceOf(AccessDeniedError);
  await alice.editMessage(reply.id, "Corrected");
  expect((await seen(bob))?.body).toBe("Corrected");
  await alice.deleteMessage(reply.id);
  expect((await seen(bob))?.deletedAt).not.toBeNull();
});

test("mention search offers the owner's assistant only to its owner", async () => {
  const assistant = await externalAssistant();
  const alice = f.messaging("alice");
  const channel = await alice.createConversation({
    kind: "channel",
    name: "team",
    emails: ["bob@example.com"],
  });
  await alice.addAgent(channel.id, assistant.id);
  const search = (userId: string) =>
    f.context(userId).search({ query: "mu", kind: "agent", conversationId: channel.id, limit: 5 });
  expect(await search("alice")).toEqual([
    expect.objectContaining({
      kind: "agent",
      id: assistant.actorId,
      title: "Muse",
      agentId: assistant.id,
      avatar: assistant.avatar,
      provider: "muse",
    }),
  ]);
  expect(await search("bob")).toEqual([]);
  const [mention] = await f
    .context("bob")
    .messagePage([(await alice.sendMessage(channel.id, `@[agent:${assistant.actorId}] go`)).id]);
  expect(mention!.agents).toEqual([{ id: assistant.actorId, name: "Muse" }]);
});

test("the assistant can open its owner's record discussion first and post there", async () => {
  const assistant = await externalAssistant();
  const owner = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const task = await recordFixtures.task(owner);
  const id = await ensureDiscussion(
    new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: assistant.actorId }),
    task.entityId,
  );
  const [opened] = await f.db
    .select({ createdBy: messagingConversations.createdBy })
    .from(messagingConversations)
    .where(eq(messagingConversations.id, id));
  expect(opened).toEqual({ createdBy: "alice" });
  const root = await f.messaging("alice").sendMessage(id, "Notes");
  expect((await assistant.chat.sendMessage(id, "Added", root.id)).authorType).toBe("agent");
});

test("a disabled assistant cannot post, and a removed one's DMs are deleted", async () => {
  const assistant = await externalAssistant();
  const alice = f.messaging("alice");
  const dm = await alice.createConversation({ kind: "agent_dm", agentIds: [assistant.id] });
  const channel = await alice.createConversation({ kind: "channel", name: "team" });
  const root = await alice.sendMessage(dm.id, "Ping");
  await assistant.repository.update({ id: assistant.id, enabled: false });
  expect(await rejection(assistant.chat.sendMessage(dm.id, "Pong", root.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(alice.addAgent(channel.id, assistant.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  await assistant.repository.remove(assistant.id);
  await f.db.transaction((tx) => deleteExternalAssistantDirectMessages(tx, "alice", assistant.id));
  expect((await alice.listConversations()).map(({ id }) => id)).toEqual([channel.id]);
});
