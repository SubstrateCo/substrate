import { AccessDeniedError, ValidationError } from "../../../errors";
import { messagingMessages } from "../../../schema";
import { executionFixture } from "../../../testing/agent-work/execution";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { createMessagingService } from "../../messaging/service";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const { agentIdentity, executeAgentTool, fixture, turn } = executionFixture(f);

const edit = (messageId: string, body: string) => ({
  requestId: crypto.randomUUID(),
  messageId,
  body,
});

async function stored(id: string) {
  const [row] = await f.db.select().from(messagingMessages).where(eq(messagingMessages.id, id));
  return row!;
}

test("an agent edits its own reply, and everyone reads the new text as edited", async () => {
  const { human, call } = await fixture();
  const channel = await human.createConversation({ kind: "channel", name: "launch" });
  const root = await human.sendMessage(channel.id, "When do we launch?");
  const sent = await call("reply", {
    requestId: crypto.randomUUID(),
    to: { conversationId: channel.id, threadId: root.id },
    body: "We launch on Tuesday.",
  });

  const edited = await call("update_messages", edit(sent.messageId, "We launch on Thursday."));

  expect(edited).toEqual({
    messageId: sent.messageId,
    conversationId: channel.id,
    threadId: root.id,
    editedAt: expect.any(String),
  });
  expect((await call("read_thread", { messageId: root.id })).replies.items).toMatchObject([
    { id: sent.messageId, body: "We launch on Thursday." },
  ]);
  expect((await human.listMessages(channel.id, root.id))[0]).toMatchObject({
    body: "We launch on Thursday.",
    editedAt: expect.any(Date),
  });
});

test("an agent cannot edit its owner's message or another agent's message", async () => {
  const { identity, human, call } = await fixture();
  const channel = await human.createConversation({ kind: "channel", name: "team" });
  const owners = await human.sendMessage(channel.id, "Owner text");
  const other = await agentIdentity("alice", "Second");
  const others = await executeAgentTool(
    f.db,
    other.identity,
    "reply",
    {
      requestId: crypto.randomUUID(),
      to: { conversationId: channel.id, threadId: owners.id },
      body: "Second's text",
    },
    turn,
  );

  for (const id of [owners.id, others.output.messageId]) {
    const rejected = await rejection(call("update_messages", edit(id, "Rewritten")));
    expect(rejected).toBeInstanceOf(ValidationError);
    expect(rejected).toMatchObject({
      message: expect.stringContaining("only messages you posted"),
    });
    expect(await stored(id)).toMatchObject({ editedAt: null });
  }
  expect(identity.actorEntityId).not.toBe(other.identity.actorEntityId);
});

test("an agent cannot edit a message it can no longer read or that was deleted", async () => {
  const { human, call } = await fixture();
  const bob = createMessagingService(f.db, { organizationId: f.orgA, userId: "bob" });
  const hidden = await bob.createConversation({ kind: "channel", name: "secret", private: true });
  const secret = await bob.sendMessage(hidden.id, "private");
  expect(await rejection(call("update_messages", edit(secret.id, "Leaked")))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await stored(secret.id)).toMatchObject({ body: "private", editedAt: null });

  const channel = await human.createConversation({ kind: "channel", name: "drafts" });
  const root = await human.sendMessage(channel.id, "Draft");
  const sent = await call("reply", {
    requestId: crypto.randomUUID(),
    to: { conversationId: channel.id, threadId: root.id },
    body: "Agent reply",
  });
  // Deleting a root deletes its replies.
  await human.deleteMessage(root.id);
  const deleted = await rejection(call("update_messages", edit(sent.messageId, "Back")));
  expect(deleted).toBeInstanceOf(ValidationError);
  expect(deleted).toMatchObject({ message: expect.stringContaining("deleted") });
  expect(await stored(sent.messageId)).toMatchObject({ body: "", editedAt: null });
});
