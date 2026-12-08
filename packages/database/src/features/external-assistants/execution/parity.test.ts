import type { McpOutput } from "@substrate/contracts/agent-tools/tools";
import type { ApprovalPendingResult } from "@substrate/contracts/external-assistants";
import type { ExternalToolOutput } from "@substrate/contracts/external-assistants/tools";

import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { externalInboxItems, messagingMessages } from "../../../schema";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { detail } from "../../../testing/agent-work/mcp";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { assistantDm, externalAssistant, inboxOf, joinConversation } from "../inbox/test-support";
import { executeExternalTool, type ExternalToolArguments } from "./execution";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const owner = () => ({ userId: "alice", organizationId: f.orgA });

type Assistant = Awaited<ReturnType<typeof externalAssistant>>;

async function call<T>(
  assistant: Assistant,
  name: string,
  input: ExternalToolArguments,
  itemId?: string,
) {
  const { result } = await executeExternalTool(
    f.db,
    assistant.identity,
    { name, input, itemId },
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

test("share_record runs only for the owner's open item, as an agent's runs only in an interactive turn", async () => {
  const { assistant, itemId } = await ownerItem();
  const project = await f.forActor(f.alice).projects.create({ name: "Launch" });
  const share = (item?: string) =>
    call<McpOutput<"share_record">>(
      assistant,
      "share_record",
      { requestId: requestId(), recordId: project.entityId, actorId: f.bob, level: "view" },
      item,
    );
  const other = await externalAssistant(f, "alice", "Dots");
  await f.messaging("alice").sendMessage((await assistantDm(f, other)).id, "Not for Muse");
  const othersItem = (await inboxOf(f, other.id))[0]!.id;
  for (const item of [undefined, await subscriptionItem(assistant), othersItem]) {
    const error = await rejection(share(item));
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.message).toContain("Pass itemId");
  }
  const members = async () =>
    detail(
      "project",
      await call<McpOutput<"get_record">>(assistant, "get_record", { recordId: project.entityId }),
    ).members.map((row) => row.actor.id);
  expect(await members()).not.toContain(f.bob);

  // Claimed as in progress, the item is still open.
  await call(assistant, "acknowledge_item", { itemId, state: "in_progress", expectedRevision: 1 });
  expect(await share(itemId)).toEqual({
    recordId: project.entityId,
    actorId: f.bob,
    level: "view",
  });
  expect(await members()).toContain(f.bob);

  // A handled item is no longer the owner's live request: it cannot be replayed to share more.
  await call(assistant, "acknowledge_item", { itemId, state: "handled", expectedRevision: 2 });
  expect(await rejection(share(itemId))).toBeInstanceOf(ValidationError);
});

test("reply for a subscription item posts with to, but cannot ask or share files, as a background turn", async () => {
  const assistant = await externalAssistant(f);
  const channel = await f.messaging("alice").createConversation({ kind: "channel", name: "news" });
  const root = await f.messaging("alice").sendMessage(channel.id, "Weekly digest");
  const itemId = await subscriptionItem(assistant);
  const reply = (extra: ExternalToolArguments) =>
    call<ExternalToolOutput<"reply">>(assistant, "reply", {
      requestId: requestId(),
      itemId,
      expectedRevision: 1,
      to: { conversationId: channel.id, threadId: root.id },
      body: "Two records changed.",
      ...extra,
    });
  const refused: [ExternalToolArguments, string][] = [
    [{ ask: { question: "Shall I fix them?" } }, "reply with ask"],
    [
      { attachments: [{ type: "uploaded_file", fileId: crypto.randomUUID() }] },
      "reply with attachments",
    ],
  ];
  for (const [extra, operation] of refused) {
    const error = await rejection(reply(extra));
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.message).toStartWith(`${operation} runs only for your owner's own request.`);
  }
  const posted = await reply({});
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

test("create_channel and attach_file take the owner's item; without it they write nothing", async () => {
  const { assistant, itemId } = await ownerItem();
  const input = { requestId: requestId(), name: "launch-room", memberActorIds: [f.bob] };
  expect(await rejection(call(assistant, "create_channel", input))).toBeInstanceOf(ValidationError);
  const channel = await call<McpOutput<"create_channel">>(
    assistant,
    "create_channel",
    input,
    itemId,
  );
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
  expect(await rejection(call(assistant, "attach_file", { ...attach, file }))).toBeInstanceOf(
    ValidationError,
  );
  // With the item, the call reaches the agents' handler, which checks the file itself.
  expect(
    await rejection(call(assistant, "attach_file", { ...attach, file }, itemId)),
  ).toBeInstanceOf(AccessDeniedError);
});

test("settle_thread settles as the assistant, and edit_message edits only its own message", async () => {
  const { assistant, dm, itemId } = await ownerItem();
  const posted = await call<ExternalToolOutput<"reply">>(assistant, "reply", {
    requestId: requestId(),
    itemId,
    body: "Draft",
  });
  const edited = await call<McpOutput<"edit_message">>(assistant, "edit_message", {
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
    call(assistant, "edit_message", {
      requestId: requestId(),
      messageId: aliceMessage!.id,
      body: "Changed",
    }),
  );
  expect(refused).toBeInstanceOf(ValidationError);
  expect(refused.message).toContain("only messages you posted");

  const settled = await call<McpOutput<"settle_thread">>(assistant, "settle_thread", {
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

test("move_messages waits for the owner: approval runs it once, a decline runs nothing", async () => {
  const assistant = await externalAssistant(f);
  const alice = f.messaging("alice");
  const channel = await alice.createConversation({ kind: "channel", name: "ops" });
  await joinConversation(f, channel.id, assistant);
  const root = await alice.sendMessage(channel.id, "Incident");
  const first = await alice.sendMessage(channel.id, "Detail one");
  const second = await alice.sendMessage(channel.id, "Detail two");
  const threadOf = async (id: string) =>
    (
      await f.db
        .select({ threadId: messagingMessages.threadId })
        .from(messagingMessages)
        .where(eq(messagingMessages.id, id))
    )[0]!.threadId;
  const propose = (messageId: string) =>
    call<ApprovalPendingResult>(assistant, "move_messages", {
      requestId: requestId(),
      messageIds: [messageId],
      to: "thread",
      threadId: root.id,
    });
  const approved = await propose(first.id);
  expect(approved.status).toBe("approval_pending");
  expect(await threadOf(first.id)).toBeNull();
  const work = await ownerAgentWork(f.db, owner());
  expect((await work.approveAssistantProposal(approved.requestId)).result.status).toBe("executed");
  expect(await threadOf(first.id)).toBe(root.id);
  expect(await rejection(work.approveAssistantProposal(approved.requestId))).toBeInstanceOf(
    ConflictError,
  );

  const declined = await propose(second.id);
  await work.declineAssistantProposal(declined.requestId);
  expect(await threadOf(second.id)).toBeNull();
});
