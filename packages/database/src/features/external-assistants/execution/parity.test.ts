import type { McpOutput } from "@substrate/contracts/agent-tools/tools";
import type { ExternalToolOutput } from "@substrate/contracts/external-assistants/tools";

import { AccessDeniedError, ValidationError } from "../../../errors";
import { accessRequests, externalInboxItems, messagingMessages } from "../../../schema";
import { detail } from "../../../testing/agent-work/mcp";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { assistantDm, externalAssistant, inboxOf, joinConversation } from "../inbox/test-support";
import { executeExternalTool, type ExternalToolArguments } from "./execution";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();

type Assistant = Awaited<ReturnType<typeof externalAssistant>>;

async function call<T>(assistant: Assistant, name: string, input: ExternalToolArguments) {
  const { result } = await executeExternalTool(
    f.db,
    assistant.identity,
    { name, input },
    { serverUrl: "https://api.example.test" },
  );
  // SAFETY: each test names the tool whose output it reads.
  return result as T;
}

/** Alice's assistant with one direct message from her: an owner item. */
async function ownerItem() {
  const assistant = await externalAssistant(f);
  const dm = await assistantDm(f, assistant);
  await f.messaging("alice").sendMessage(dm.id, "Please do it");
  const [item] = await inboxOf(f, assistant.id);
  return { assistant, dm, itemId: item!.id };
}

/** An item that the owner's own action did not create. */
async function subscriptionItem(assistant: Assistant) {
  const [item] = await f.db
    .insert(externalInboxItems)
    .values({
      organizationId: f.orgA,
      assistantId: assistant.id,
      reason: "subscription",
      sourceRef: {},
      dedupeKey: `subscription:${crypto.randomUUID()}`,
    })
    .returning();
  return item!.id;
}

const requestId = () => crypto.randomUUID();

test("request_record_access requests the human owner's grant and checks both kinds of replay", async () => {
  const assistant = await externalAssistant(f);
  const bob = await f.forSession("bob");
  const { result: project } = await bob.projects.create({ name: "Private launch" });
  const input = {
    requestId: requestId(),
    recordId: project.entityId,
    level: "view",
    reason: "Review the launch.",
  };
  const request = () =>
    call<Extract<McpOutput<"request_record_access">, { status: string }>>(
      assistant,
      "request_record_access",
      input,
    );
  const pending = await request();
  expect(pending).toEqual({ status: "pending", accessRequestId: expect.any(String) });
  expect(await request()).toEqual(pending);
  expect(await f.db.select().from(accessRequests)).toMatchObject([
    { id: pending.accessRequestId, requesterActorEntityId: f.alice },
  ]);
  expect(await bob.feed.list()).toHaveLength(1);
  await bob.accessRequests.decide(pending.accessRequestId!, "approve");
  const granted = { ...input, requestId: requestId() };
  expect(await call(assistant, "request_record_access", granted)).toEqual({
    status: "already_granted",
    accessRequestId: null,
  });
  await bob.projects.revoke(project.entityId, f.alice);
  expect(await rejection(call(assistant, "request_record_access", granted))).toBeInstanceOf(
    AccessDeniedError,
  );
  await f.db.delete(accessRequests).where(eq(accessRequests.id, pending.accessRequestId!));
  expect(await rejection(request())).toBeInstanceOf(AccessDeniedError);
});

test("share_records runs with the owner's access without an inbox item", async () => {
  const assistant = await externalAssistant(f);
  const project = await f.forActor(f.alice).projects.create({ name: "Launch" });
  const input = {
    requestId: requestId(),
    recordId: project.entityId,
    actorId: f.bob,
    level: "view",
  };
  const members = async () =>
    detail(
      "project",
      await call<Extract<McpOutput<"get_records">, { detail: unknown }>>(assistant, "get_records", {
        recordId: project.entityId,
      }),
    ).members.map((row) => row.actor.id);
  expect(await members()).not.toContain(f.bob);

  expect(await call(assistant, "share_records", input)).toEqual({
    recordId: project.entityId,
    actorId: f.bob,
    level: "view",
  });
  expect(await members()).toContain(f.bob);

  const other = await f.forActor(f.bob).projects.create({ name: "Private" });
  expect(
    await rejection(
      call(assistant, "share_records", {
        ...input,
        requestId: requestId(),
        recordId: other.entityId,
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("reply for a subscription item posts to the specified thread and handles the item", async () => {
  const assistant = await externalAssistant(f);
  const channel = await f.messaging("alice").createConversation({ kind: "channel", name: "news" });
  const root = await f.messaging("alice").sendMessage(channel.id, "Weekly digest");
  const itemId = await subscriptionItem(assistant);
  const posted = await call<ExternalToolOutput<"reply">>(assistant, "reply", {
    requestId: requestId(),
    itemId,
    expectedRevision: 1,
    to: { conversationId: channel.id, threadId: root.id },
    body: "Two records changed.",
  });
  expect(posted).toMatchObject({
    conversationId: channel.id,
    threadId: root.id,
    handledItemId: itemId,
  });
  const authored = await f.db
    .select({ id: messagingMessages.id })
    .from(messagingMessages)
    .where(eq(messagingMessages.authorActorEntityId, assistant.actorId));
  expect(authored).toEqual([{ id: posted.messageId }]);
});

test("create_channels and attach_files check membership and file access without an item", async () => {
  const assistant = await externalAssistant(f);
  const input = { requestId: requestId(), name: "launch-room", memberActorIds: [f.bob] };
  const channel = await call<McpOutput<"create_channels">>(assistant, "create_channels", input);
  if ("records" in channel) throw new Error("Expected a single channel result");
  expect(await call(assistant, "create_channels", input)).toEqual(channel);
  expect(channel).toMatchObject({ name: "launch-room", private: false });
  expect(channel.members.map((person) => person.id).toSorted()).toEqual(
    [f.alice, f.bob].toSorted(),
  );

  const task = await f.forActor(f.alice).tasks.create({
    projectEntityId: (await f.forActor(f.alice).projects.create({ name: "Work" })).entityId,
    title: "Ship",
  });
  const attach = { requestId: requestId(), recordId: task.entityId };
  const file = { type: "uploaded_file", fileId: crypto.randomUUID() };
  expect(await rejection(call(assistant, "attach_files", { ...attach, file }))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("update_threads settles as the assistant, and update_messages edits only its own message", async () => {
  const { assistant, dm, itemId } = await ownerItem();
  const posted = await call<ExternalToolOutput<"reply">>(assistant, "reply", {
    requestId: requestId(),
    itemId,
    body: "Draft",
  });
  const edited = await call<McpOutput<"update_messages">>(assistant, "update_messages", {
    requestId: requestId(),
    messageId: posted.messageId,
    body: "Final",
  });
  expect(edited).toMatchObject({ messageId: posted.messageId, editedAt: expect.any(String) });
  const [row] = await f.db
    .select({ body: messagingMessages.body })
    .from(messagingMessages)
    .where(eq(messagingMessages.id, posted.messageId));
  expect(row!.body).toBe("Final");

  const [aliceMessage] = await f.db
    .select()
    .from(messagingMessages)
    .where(
      and(eq(messagingMessages.conversationId, dm.id), eq(messagingMessages.body, "Please do it")),
    );
  const refused = await rejection(
    call(assistant, "update_messages", {
      requestId: requestId(),
      messageId: aliceMessage!.id,
      body: "Changed",
    }),
  );
  expect(refused).toBeInstanceOf(ValidationError);
  expect(refused.message).toContain("only messages you posted");

  const settled = await call<McpOutput<"update_threads">>(assistant, "update_threads", {
    requestId: requestId(),
    messageId: posted.messageId,
  });
  expect(settled).toMatchObject({
    messageId: aliceMessage!.id,
    settled: { by: { id: assistant.actorId, kind: "agent" } },
  });
});

test("list_notifications reads the owner's feed, as for an agent", async () => {
  const { assistant } = await ownerItem();
  const channel = await f
    .messaging("bob")
    .createConversation({ kind: "channel", name: "plans", emails: ["alice@example.com"] });
  await f.messaging("bob").sendMessage(channel.id, `@[person:${f.alice}] can you look?`);
  const feed = await call<McpOutput<"list_notifications">>(assistant, "list_notifications", {});
  expect(feed.items).toContainEqual(
    expect.objectContaining({ kind: "mention", conversationId: channel.id, agentCanOpen: true }),
  );
});

test("move_messages runs immediately without a proposal or inbox item", async () => {
  const assistant = await externalAssistant(f);
  const alice = f.messaging("alice");
  const channel = await alice.createConversation({ kind: "channel", name: "ops" });
  await joinConversation(f, channel.id, assistant);
  const root = await alice.sendMessage(channel.id, "Incident");
  const first = await alice.sendMessage(channel.id, "Detail one");
  const input = { requestId: requestId(), messageIds: [first.id], to: "thread", threadId: root.id };
  const moved = await call<McpOutput<"move_messages">>(assistant, "move_messages", input);
  expect(moved).toMatchObject({ threadId: root.id, messageIds: [first.id] });
  expect(await call(assistant, "move_messages", input)).toEqual(moved);
  const [row] = await f.db
    .select({ threadId: messagingMessages.threadId })
    .from(messagingMessages)
    .where(eq(messagingMessages.id, first.id));
  expect(row!.threadId).toBe(root.id);
});
