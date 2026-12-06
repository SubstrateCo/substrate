import { ValidationError } from "../../../errors";
import { messagingMessages } from "../../../schema";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn, routineTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { createMessagingService } from "../../messaging/service";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { ZodError } from "zod";

const f = setupDatabase();

test("agent replies without a thread are rejected in every kind of conversation", async () => {
  const x = await mcpFixture(f);
  const channel = await x.alice.createConversation({ kind: "channel", name: "General" });
  const group = await x.alice.createConversation({
    kind: "group",
    emails: ["bob@example.com"],
    agentIds: [x.agent.agentId],
  });
  const dm = await x.alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const project = await f.forActor(f.alice).projects.create({ name: "Work" });
  const task = await f.forActor(f.alice).tasks.create({
    projectEntityId: project.entityId,
    title: "Work",
  });
  const discussionId = await f.forActor(f.alice).tasks.ensureDiscussion(task.entityId);
  for (const conversationId of [x.dm.id, dm.id, channel.id, group.id, discussionId]) {
    const error = await rejection(
      x.call(
        "reply",
        { requestId: crypto.randomUUID(), body: "No thread", to: { conversationId } },
        dmTurn(x.dm.id),
      ),
    );
    expect(error).toBeInstanceOf(ZodError);
    expect(error.message).toContain("thread");
    expect(
      await f.db
        .select()
        .from(messagingMessages)
        .where(eq(messagingMessages.conversationId, conversationId)),
    ).toEqual([]);
  }
});

test("a background turn without a thread starts one in the agent's own direct conversation", async () => {
  const x = await mcpFixture(f);
  const report = { conversationId: x.dm.id, threadId: null };
  const routine = routineTurn(report);
  const first = await x.call("reply", { requestId: crypto.randomUUID(), body: "Report" }, routine);
  expect(first).toMatchObject({ conversationId: x.dm.id, threadId: null });
  // The session keeps the thread it started: its next turn replies under the first message.
  const second = await x.call("reply", { requestId: crypto.randomUUID(), body: "More" }, routine);
  expect(second).toMatchObject({ conversationId: x.dm.id, threadId: first.messageId });
  expect((await x.alice.listMessages(x.dm.id)).map((message) => message.id)).toEqual([
    first.messageId,
  ]);
});

test("a background turn starts no thread outside the agent's own direct conversation", async () => {
  const x = await mcpFixture(f);
  const channel = await x.alice.createConversation({ kind: "channel", name: "General" });
  await x.alice.addAgent(channel.id, x.agent.agentId);
  expect(
    await rejection(
      x.call(
        "reply",
        { requestId: crypto.randomUUID(), body: "Report" },
        routineTurn({ conversationId: channel.id, threadId: null }),
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await x.alice.listMessages(channel.id)).toEqual([]);
  // An interactive turn never starts a thread, also in the direct conversation.
  expect(
    await rejection(
      x.call(
        "reply",
        { requestId: crypto.randomUUID(), body: "Top-level" },
        {
          ...dmTurn(x.dm.id),
          origin: null,
          destination: { conversationId: x.dm.id, threadId: null },
        },
      ),
    ),
  ).toBeInstanceOf(ValidationError);
});

test("an explicit thread works for a background turn", async () => {
  const x = await mcpFixture(f);
  const root = await x.alice.sendMessage(x.dm.id, "Reports here");
  const sent = await x.call(
    "reply",
    { requestId: crypto.randomUUID(), body: "Report" },
    routineTurn({ conversationId: x.dm.id, threadId: root.id }),
  );
  expect(sent).toMatchObject({ conversationId: x.dm.id, threadId: root.id });
});
test("the messaging write boundary rejects agent top-level posts but allows human roots", async () => {
  const x = await mcpFixture(f);
  const agentChat = createMessagingService(f.db, x.agentIdentity);
  expect(await rejection(agentChat.sendMessage(x.dm.id, "Top-level"))).toBeInstanceOf(
    ValidationError,
  );
  const root = await x.alice.sendMessage(x.dm.id, "Question");
  const reply = await agentChat.sendMessage(x.dm.id, "Answer", root.id);
  expect(reply).toMatchObject({ threadId: root.id, authorType: "agent" });
  expect((await x.alice.listMessages(x.dm.id)).map((message) => message.id)).toEqual([root.id]);
});

test("existing agent top-level messages remain where they are and can receive thread replies", async () => {
  const x = await mcpFixture(f);
  const [legacy] = await f.db
    .insert(messagingMessages)
    .values({
      conversationId: x.dm.id,
      authorActorEntityId: x.agent.actorId,
      authorOrganizationId: f.orgA,
      body: "An existing top-level agent message",
    })
    .returning();
  const sent = await x.call(
    "reply",
    {
      requestId: crypto.randomUUID(),
      body: "Now in a thread",
      to: { conversationId: x.dm.id, threadId: legacy!.id },
    },
    dmTurn(x.dm.id),
  );
  expect(sent.threadId).toBe(legacy!.id);
  expect(
    (await x.alice.listMessages(x.dm.id)).map((message) => [message.id, message.threadId]),
  ).toEqual([[legacy!.id, null]]);
});
