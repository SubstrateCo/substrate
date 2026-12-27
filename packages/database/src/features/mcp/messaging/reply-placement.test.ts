import { sessionKeys } from "@substrate/contracts/agent-work";

import { ValidationError } from "../../../errors";
import { agentSessions, agentSubscriptions, agentTurns, messagingMessages } from "../../../schema";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { committedResult, executeTurnTool } from "../../../testing/agent-work/tool-execution";
import { dmTurn, routineTurn, threadTurn, type TurnSpec } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { raceCommit } from "../../../testing/locks";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

const places = async (conversationId: string) =>
  (
    await f.db
      .select({ body: messagingMessages.body, threadId: messagingMessages.threadId })
      .from(messagingMessages)
      .where(eq(messagingMessages.conversationId, conversationId))
      .orderBy(messagingMessages.createdAt, messagingMessages.id)
  ).map((row) => [row.body, row.threadId]);

test("a reply elsewhere needs a thread or topLevel, and topLevel posts at the top level", async () => {
  const x = await mcpFixture(f);
  const channel = await x.alice.createConversation({ kind: "channel", name: "General" });
  const group = await x.alice.createConversation({
    kind: "group",
    emails: ["bob@example.com"],
    agentIds: [x.agent.agentId],
  });
  const project = await f.forActor(f.alice).projects.create({ name: "Work" });
  const task = await f.forActor(f.alice).tasks.create({
    projectEntityId: project.entityId,
    title: "Work",
  });
  const discussionId = await f.forActor(f.alice).tasks.ensureDiscussion(task.entityId);
  for (const conversationId of [x.dm.id, channel.id, group.id, discussionId]) {
    const error = await rejection(
      x.call(
        "reply",
        { requestId: crypto.randomUUID(), body: "No thread", to: { conversationId } },
        dmTurn(x.dm.id),
      ),
    );
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.message).toContain("topLevel");
    const sent = await x.call(
      "reply",
      {
        requestId: crypto.randomUUID(),
        body: "Announcement",
        topLevel: true,
        to: { conversationId },
      },
      dmTurn(x.dm.id),
    );
    expect(sent).toMatchObject({ conversationId, threadId: null });
    expect(await places(conversationId)).toEqual([["Announcement", null]]);
  }
});

test("topLevel together with to.threadId is rejected before anything posts", async () => {
  const x = await mcpFixture(f);
  const root = await x.alice.sendMessage(x.dm.id, "Question");
  const error = await rejection(
    x.call(
      "reply",
      {
        requestId: crypto.randomUUID(),
        body: "Both",
        topLevel: true,
        to: { conversationId: x.dm.id, threadId: root.id },
      },
      dmTurn(x.dm.id),
    ),
  );
  expect(error).toBeInstanceOf(ValidationError);
  expect(await places(x.dm.id)).toEqual([["Question", null]]);
});

test("topLevel in a thread turn posts a new message in the turn's conversation", async () => {
  const x = await mcpFixture(f);
  const channel = await x.alice.createConversation({ kind: "channel", name: "General" });
  const root = await x.alice.sendMessage(channel.id, "Plan the launch");
  const turn = threadTurn(channel.id, root.id);
  const answer = await x.call("reply", { requestId: crypto.randomUUID(), body: "Answer" }, turn);
  expect(answer).toMatchObject({ conversationId: channel.id, threadId: root.id });
  const news = await x.call(
    "reply",
    { requestId: crypto.randomUUID(), body: "Launch is on the 20th", topLevel: true },
    turn,
  );
  expect(news).toMatchObject({ conversationId: channel.id, threadId: null });
});

test("an interactive turn without a thread replies only with topLevel", async () => {
  const x = await mcpFixture(f);
  const turn: TurnSpec = {
    ...dmTurn(x.dm.id),
    origin: null,
    destination: { conversationId: x.dm.id, threadId: null },
  };
  expect(
    await rejection(x.call("reply", { requestId: crypto.randomUUID(), body: "Lost" }, turn)),
  ).toBeInstanceOf(ValidationError);
  const sent = await x.call(
    "reply",
    { requestId: crypto.randomUUID(), body: "New topic", topLevel: true },
    turn,
  );
  expect(sent).toMatchObject({ conversationId: x.dm.id, threadId: null });
});

test("each routine run posts a new top-level message, in a channel or the direct conversation", async () => {
  const x = await mcpFixture(f);
  const channel = await x.alice.createConversation({ kind: "channel", name: "Reports" });
  for (const conversationId of [channel.id, x.dm.id]) {
    const firstRun = routineTurn({ conversationId, threadId: null });
    const report = await x.call(
      "reply",
      { requestId: crypto.randomUUID(), body: "Monday" },
      firstRun,
    );
    expect(report).toMatchObject({ conversationId, threadId: null });
    const more = await x.call(
      "reply",
      { requestId: crypto.randomUUID(), body: "Detail" },
      firstRun,
    );
    expect(more).toMatchObject({ conversationId, threadId: report.messageId });
    // The next run of the same routine session is a new turn, with a new top-level report.
    const nextRun = { ...firstRun };
    const next = await x.call(
      "reply",
      { requestId: crypto.randomUUID(), body: "Tuesday" },
      nextRun,
    );
    expect(next).toMatchObject({ conversationId, threadId: null });
    expect(await places(conversationId)).toEqual([
      ["Monday", null],
      ["Detail", report.messageId],
      ["Tuesday", null],
    ]);
  }
});

test("a subscription's reports stay in the thread its first report started", async () => {
  const x = await mcpFixture(f);
  const [source] = await f.db
    .insert(agentSubscriptions)
    .values({
      organizationId: f.orgA,
      userAgentId: x.agent.agentId,
      ownerUserId: "alice",
      agentActorEntityId: x.agent.actorId,
      scope: "type",
      entityTypes: ["task"],
      filter: {
        groups: ["progress"],
        changedFields: [],
        taskStatus: null,
        rootMessagesOnly: false,
      },
      status: "active",
      createdBy: "owner",
      destinationConversationId: x.dm.id,
    })
    .returning();
  const first: TurnSpec = {
    key: sessionKeys.subscription(source!.id),
    kind: "unattended",
    origin: null,
    destination: { conversationId: x.dm.id, threadId: null },
  };
  const turn = await x.turn(first);
  const more = { requestId: crypto.randomUUID(), body: "Detail" };
  const detail = await raceCommit(
    async (tx) => {
      const execution = await executeTurnTool(
        tx,
        { ...x.agentIdentity, installationId: x.agent.identity.installationId },
        "reply",
        { requestId: crypto.randomUUID(), body: "Changed" },
        turn,
        first.kind,
      );
      expect(committedResult("reply", execution.result).output.threadId).toBeNull();
    },
    () => x.call("reply", more, first),
  );
  expect(await x.call("reply", more, first)).toEqual(detail);
  const [charged] = await f.db
    .select({ calls: agentTurns.goalToolCalls })
    .from(agentTurns)
    .where(eq(agentTurns.id, turn.turnId));
  expect(charged?.calls).toBe(2);
  const [report] = await f.db
    .select()
    .from(messagingMessages)
    .where(eq(messagingMessages.body, "Changed"));
  expect(detail.threadId).toBe(report!.id);
  expect(await places(x.dm.id)).toEqual([
    ["Changed", null],
    ["Detail", report!.id],
  ]);
  const [session] = await f.db.select().from(agentSessions).where(eq(agentSessions.key, first.key));
  expect(session?.destinationThreadId).toBe(report!.id);
  const [saved] = await f.db
    .select()
    .from(agentSubscriptions)
    .where(eq(agentSubscriptions.id, source!.id));
  expect(saved?.destinationThreadId).toBe(report!.id);
  const next = await x.call(
    "reply",
    { requestId: crypto.randomUUID(), body: "Changed again" },
    { ...first },
  );
  expect(next).toMatchObject({ conversationId: x.dm.id, threadId: report!.id });
});

test("an approved stored post can be a new top-level message", async () => {
  const x = await mcpFixture(f);
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Task discussion" });
  const task = await repos.tasks.create({ projectEntityId: project.entityId, title: "Follow up" });
  const conversationId = await repos.tasks.ensureDiscussion(task.entityId);
  const requestId = await x.propose(
    "reply",
    {
      requestId: crypto.randomUUID(),
      body: "Progress to share",
      topLevel: true,
      to: { conversationId },
    },
    dmTurn(x.dm.id, "unattended"),
  );
  const { outcome } = (await (await ownerAgentWork(f.db, x.owner)).approveProposal(requestId))
    .result;
  expect(outcome).toMatchObject({ status: "executed", result: { conversationId, threadId: null } });
  expect(await places(conversationId)).toEqual([["Progress to share", null]]);
});
