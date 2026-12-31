import {
  POLICY_ROTATE_BELOW,
  POLICY_VERSION,
  policyChangesSince,
} from "@substrate/contracts/agent-tools";
import type { LocalToolRequest } from "@substrate/contracts/agent-tools/mcp";

import type { HostFinish } from "../ports.ts";
import {
  agentId,
  CodeError,
  deferred,
  organizationId,
  permissionRequest,
  runtimeFixture,
} from "./test-support.ts";
import { afterEach, expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let fixture: Awaited<ReturnType<typeof runtimeFixture>> | undefined;
afterEach(async () => {
  await fixture?.close();
  fixture = undefined;
});

async function started(options: Parameters<typeof runtimeFixture>[0] = {}) {
  fixture = await runtimeFixture(options);
  await fixture.runtime.start();
  await fixture.settle();
  return fixture;
}

test("a claimed turn runs with its server turn context, records its transcript and reports a reply", async () => {
  const f = await started();
  const sent = await f.message({ body: "Status?" });
  const turn = f.turns()[0]!;
  expect(turn).toMatchObject({
    turnId: sent.turnId,
    sessionId: sent.sessionId,
    mode: "interactive",
  });
  expect(turn.context).toMatchObject({ turnId: sent.turnId, attempt: 1 });
  expect(turn.input.text).toContain(">Status?</item>");
  expect(f.hostCalls("start").map((call) => call.body)).toEqual([
    {
      attempt: 1,
      droppedItemIds: [],
      sourceMessages: [expect.objectContaining({ messageId: sent.messageId })],
    },
  ]);

  await f.emit(turn.turnId, {
    type: "item.started",
    itemId: "i1",
    itemType: "mcp",
    title: "search",
  });
  await f.emit(turn.turnId, { type: "item.completed", itemId: "i1", status: "completed" });
  await f.completeWithReply(turn.turnId);
  expect((await f.runtime.turnEvents(turn.turnId)).map((event) => event.kind)).toEqual([
    "turn_started",
    "tool_started",
    "tool_completed",
    "output",
    "turn_finished",
  ]);
  expect(f.finished(turn.turnId)).toMatchObject({
    attempt: 1,
    status: "completed",
    outcome: "replied",
    interruption: null,
  } satisfies Partial<HostFinish>);
  expect(f.status(turn.turnId)).toBe("completed");
  const [run] = await f.runtime.turnRuns(turn.turnId);
  expect(run).toMatchObject({ attempt: 1, sessionId: sent.sessionId, epoch: 0, eventCount: 5 });
  // The renderer's view leaves out the envelope; the local store keeps it.
  expect(run).not.toHaveProperty("envelope");
  const [stored] = await f.store.turnRuns.forTurn(organizationId, turn.turnId);
  expect(stored!.envelope).toBe(turn.input.text);
});

test("a tool start reports the activity once the report window passes, without a host cycle", async () => {
  const f = await started();
  await f.message();
  const turn = f.turns()[0]!;
  const cycles = f.hostCalls("reconcile").length;
  await f.emit(turn.turnId, {
    type: "item.started",
    itemId: "i1",
    itemType: "mcp",
    title: "search",
  });
  // The start carried the sources, so nothing is posted until the report window passes.
  expect(f.hostCalls("progress").filter((call) => call.turnId === turn.turnId)).toHaveLength(0);
  await f.advance(2_000);
  expect(f.hostCalls("progress").at(-1)!.body).toMatchObject({ attempt: 1, activity: "search" });
  expect(f.hostCalls("reconcile")).toHaveLength(cycles);
});

test("tool progress and plans survive local persistence without changing the work outcome", async () => {
  const f = await started();
  await f.message();
  const turn = f.turns()[0]!;
  await f.emit(turn.turnId, { type: "item.started", itemId: "t", itemType: "read", title: "Read" });
  await f.emit(turn.turnId, {
    type: "item.updated",
    itemId: "t",
    itemType: "read",
    title: "Read · config.ts",
    status: "paused",
    summary: "Waiting for access.",
  });
  const plan = {
    id: "p",
    steps: [{ text: "Inspect configuration", status: "in_progress" as const }],
  };
  await f.emit(turn.turnId, { type: "plan.updated", plan });
  await f.emit(turn.turnId, { type: "item.completed", itemId: "t", status: "cancelled" });
  await f.completeWithReply(turn.turnId);
  const events = await f.runtime.turnEvents(turn.turnId);
  expect(events.find((event) => event.kind === "tool_updated")).toMatchObject({
    itemId: "t",
    data: {
      title: "Read · config.ts",
      itemType: "read",
      status: "paused",
      summary: "Waiting for access.",
    },
  });
  expect(events.find((event) => event.kind === "plan")).toMatchObject({ data: { plan } });
  expect(events.find((event) => event.kind === "tool_completed")).toMatchObject({
    data: { status: "cancelled" },
  });
  expect(f.finished(turn.turnId)).toMatchObject({ status: "completed", outcome: "replied" });
});

test("a reply recorded from the MCP call makes the turn replied", async () => {
  const f = await started();
  const { conversationId, messageId: root } = await f.message();
  const turn = f.turns()[0]!;
  const messageId = crypto.randomUUID();
  await f.runtime.observeToolCall(
    {
      tool: "reply",
      organizationId,
      agentId,
      turn: turn.context,
      input: { requestId: "r", body: "Done" },
    },
    {
      success: true,
      data: {
        messageId,
        conversationId,
        threadId: root,
        questionId: null,
        createdAt: new Date().toISOString(),
      },
    },
  );
  await f.emit(turn.turnId, { type: "turn.completed", result: { status: "completed" } });
  expect(f.finished(turn.turnId)?.outcome).toBe("replied");
  expect(f.turns()).toHaveLength(1);
  const outputs = await f.store.events.ofKinds(organizationId, turn.turnId, ["output"]);
  expect(outputs.map((event) => event.data)).toMatchObject([{ kind: "message", id: messageId }]);
});

test("a message the owner can no longer see is dropped at start and runs no turn", async () => {
  const f = await started();
  const sent = await f.message({ visible: false });
  expect(f.hostCalls("start").map((call) => call.body)).toEqual([
    { attempt: 1, droppedItemIds: [sent.item.id] },
  ]);
  expect(f.status(sent.turnId)).toBe("cancelled");
  expect(f.turns()).toEqual([]);
});

test("a reply arriving after claim enters the running turn only through steering", async () => {
  const f = await started({ capabilities: { steer: true, steerEvidence: true } });
  const thread = { conversationId: crypto.randomUUID(), threadId: crypto.randomUUID() };
  f.hooks.sources = async () => {
    f.hooks.sources = undefined;
    const late = f.ownerItem({ ...thread, body: "Use the revised figures" });
    f.control.waiting.push(late.item);
  };
  const first = await f.message({ ...thread, body: "Make a chart" });
  expect(f.turnCommand(first.turnId).input.text).not.toContain("Use the revised figures");
  await f.hint();
  const updates = f.commands.filter((command) => command.type === "steer");
  expect(updates).toHaveLength(1);
  expect(updates[0]).toMatchObject({
    turnId: first.turnId,
    text: expect.stringContaining(">Use the revised figures</item>"),
  });
});

test("a thread turn adds only the thread messages its session has not seen", async () => {
  const f = await started();
  const thread = { conversationId: crypto.randomUUID(), threadId: crypto.randomUUID() };
  f.threadReply({ ...thread, body: "Earlier reply" });
  const first = await f.message({ ...thread, body: "First ask" });
  expect(f.turnCommand(first.turnId).input.text).toContain(">Earlier reply</item>");
  await f.completeWithReply(first.turnId);

  await f.advance(1_000);
  f.threadReply({ ...thread, body: "Later reply" });
  const second = await f.message({ ...thread, body: "Second ask" });
  const text = f.turnCommand(second.turnId).input.text;
  expect(text).toContain(">Later reply</item>");
  expect(text).toContain(">Second ask</item>");
  expect(text).not.toContain("Earlier reply");
  expect(text).not.toContain("First ask");

  await f.completeWithReply(second.turnId);
  await f.store.nativeSessions.rotate(organizationId, second.sessionId, f.now());
  await f.advance(1_000);
  const third = await f.message({ ...thread, body: "Third ask" });
  expect(f.turnCommand(third.turnId).input.text).toContain(">Earlier reply</item>");
});

test("same-time replies and earlier unseen context survive a later steer", async () => {
  const f = await started({ capabilities: { steer: true, steerEvidence: true } });
  const thread = { conversationId: crypto.randomUUID(), threadId: crypto.randomUUID() };
  const first = await f.message({ ...thread, body: "Draft the report" });
  f.threadReply({ ...thread, body: "Same timestamp" });
  await f.advance(1_000);
  f.threadReply({ ...thread, body: "Earlier passive reply" });
  await f.advance(1_000);
  const next = f.ownerItem({ ...thread, body: "Include budget" });
  f.control.waiting.push(next.item);
  await f.hint();
  await f.emit(first.turnId, { type: "input.consumed", inputId: next.item.id });
  await f.completeWithReply(first.turnId);
  const followUp = await f.message({ ...thread, body: "Revise it" });
  const text = f.turnCommand(followUp.turnId).input.text;
  expect(text).toContain(">Same timestamp</item>");
  expect(text).toContain(">Earlier passive reply</item>");
  expect(text).not.toContain("Include budget");
  expect(text).not.toContain("Draft the report");
});

test("thread history reaches beyond one page without relaying it on the next turn", async () => {
  const f = await started();
  const thread = { conversationId: crypto.randomUUID(), threadId: crypto.randomUUID() };
  for (let i = 0; i < 60; i++) f.threadReply({ ...thread, body: `Note ${i}` });
  const first = await f.message({ ...thread, body: "Summarize" });
  const text = f.turnCommand(first.turnId).input.text;
  expect(text).toContain(">Note 0</item>");
  expect(text).toContain(">Note 59</item>");
  await f.completeWithReply(first.turnId);
  const next = await f.message({ ...thread, body: "Revise it" });
  expect(f.turnCommand(next.turnId).input.text).not.toContain(">Note ");
});

test("a fresh DM session restores only its own thread, including follow-ups", async () => {
  const f = await started();
  const first = await f.message({ body: "First topic" });
  await f.completeWithReply(first.turnId);
  const other = await f.message({ conversationId: first.conversationId, body: "Other topic" });
  expect(other.sessionId).not.toBe(first.sessionId);
  await f.completeWithReply(other.turnId);
  await f.advance(1_000);
  const followUp = await f.message({ dmReplyTo: first, body: "Include risks" });
  expect(followUp.sessionId).toBe(first.sessionId);
  await f.completeWithReply(followUp.turnId);
  await f.store.nativeSessions.rotate(organizationId, first.sessionId, f.now());
  const next = await f.message({ dmReplyTo: first, body: "Try again" });
  const text = f.turnCommand(next.turnId).input.text;
  expect(text).toContain(">First topic</item>");
  expect(text).toContain(">Include risks</item>");
  expect(text).not.toContain("Other topic");
});

test("a thread turn reports only its input messages as sources, not thread context", async () => {
  const f = await started();
  const thread = { conversationId: crypto.randomUUID(), threadId: crypto.randomUUID() };
  f.threadReply({ ...thread, body: "Earlier reply" });
  const sent = await f.message({ ...thread, body: "Ask" });
  expect(f.turnCommand(sent.turnId).input.text).toContain(">Earlier reply</item>");
  const sources = (method: "start" | "progress") =>
    f
      .hostCalls(method)
      .filter((call) => call.turnId === sent.turnId)
      .flatMap(
        // SAFETY: the fixture records each start and progress call with the host's input as body.
        (call) =>
          (call.body as { sourceMessages?: { messageId: string }[] }).sourceMessages?.map(
            (source) => source.messageId,
          ) ?? [],
      );
  // The start carries the sources. Baseline: a progress post right after the start.
  expect(sources("start")).toEqual([sent.messageId]);
  expect(sources("progress")).toEqual([]);
});

test("an open session keeps its context across a policy update and reads the update once", async () => {
  const f = await started();
  const first = await f.message();
  await f.completeWithReply(first.turnId);
  const before = (await f.store.nativeSessions.get(organizationId, first.sessionId))!;
  await f.store.nativeSessions.setPrefix(
    organizationId,
    first.sessionId,
    { prefix: before.prefix!, policyVersion: POLICY_ROTATE_BELOW, workspace: null },
    f.now(),
  );

  const second = await f.message({ dmReplyTo: first });
  for (const update of policyChangesSince(POLICY_ROTATE_BELOW))
    expect(f.turnCommand(second.turnId).input.text).toContain(update.split("\n")[0]!);
  expect(await f.store.nativeSessions.get(organizationId, first.sessionId)).toMatchObject({
    epoch: before.epoch,
    nativeSessionId: before.nativeSessionId,
    prefix: before.prefix,
    policyVersion: POLICY_VERSION,
  });
  await f.completeWithReply(second.turnId);

  const third = await f.message({ dmReplyTo: first });
  expect(f.turnCommand(third.turnId).input.text).not.toContain("Updates to your rules");
  expect(f.hostCalls("submitEpoch")).toEqual([]);
});

test("a wake the agent set reaches it as its own note", async () => {
  const f = await started();
  const session = f.control.session("dm", crypto.randomUUID());
  const wake = f.control.item(
    session.id,
    { source: "self_wake", setInTurnId: crypto.randomUUID() },
    "Check whether the invoice was paid.",
  );
  const turn = f.control.queueTurn({ session, items: [wake] });
  await f.hint();
  const command = f.turnCommand(turn.turn.id);
  expect(command.mode).toBe("unattended");
  expect(command.input.text).toContain(
    'source="self_wake" reason="Agent scheduled a follow-up" author="You" author_kind="agent"',
  );
  expect(command.input.text).toContain("Your note:\nCheck whether the invoice was paid.</item>");
});

test("an assignment keeps connected servers but not the direct native session ID", async () => {
  const f = await started();
  const server = { id: "files", name: "Files", transport: "stdio" as const, command: "files-mcp" };
  await f.store.mcpConnections.save(organizationId, server, 5);
  await f.store.mcpConnections.setAgent(organizationId, agentId, server.id, true, 7);
  const sent = await f.message();
  await f.completeWithReply(sent.turnId);
  const session = sent.session;
  const assignment = f.control.item(
    session.id,
    { source: "record_event", entityId: crypto.randomUUID(), activityId: crypto.randomUUID() },
    "New assignment.",
  );
  const turn = f.control.queueTurn({ session, items: [assignment] });
  await f.hint();
  expect(f.turnCommand(turn.turn.id).mode).toBe("interactive");
  const opens = f.commands.filter((entry) => entry.type === "open");
  expect(opens[0]).toMatchObject({ sessionId: sent.sessionId, mcpServers: [{ id: server.id }] });
  expect(opens.at(-1)).toMatchObject({
    sessionId: sent.sessionId,
    mcpServers: [{ id: server.id }],
  });
  expect(opens.at(-1)?.nativeSessionId).toBeUndefined();
});

test("an assignment waits for its own turn when an interactive workspace session is live", async () => {
  const f = await started({ capabilities: { steer: true } });
  const sent = await f.message();
  const item = f.control.item(
    sent.sessionId,
    {
      source: "record_event",
      entityId: crypto.randomUUID(),
      activityId: crypto.randomUUID(),
    },
    "New assignment.",
  );
  f.control.waiting.push(item);
  await f.hint();
  expect(
    f.commands.some((command) => command.type === "steer" && command.inputId === item.id),
  ).toBe(false);
  expect(f.control.waiting).toContainEqual(
    expect.objectContaining({ id: item.id, status: "pending" }),
  );
});

test("OpenCode runs a direct message and an unattended wake without a native profile", async () => {
  const f = await started({
    agents: [
      {
        id: agentId,
        organizationId,
        name: "Scout",
        instructions: "",
        harness: "opencode",
        enabled: true,
        disabledApps: [],
        home: true,
      },
    ],
    capabilities: { noAskProfile: false },
  });
  const sent = await f.message();
  expect(f.turnCommand(sent.turnId).mode).toBe("interactive");
  const directTools = f.toolEndpoint(sent.sessionId);
  expect(directTools).toBeDefined();
  await f.completeWithReply(sent.turnId);
  expect(f.status(sent.turnId)).toBe("completed");

  const session = sent.session;
  const wake = f.control.item(
    session.id,
    { source: "self_wake", setInTurnId: crypto.randomUUID() },
    "Check back.",
  );
  const turn = f.control.queueTurn({ session, items: [wake] });
  await f.hint();
  expect(f.turnCommand(turn.turn.id).mode).toBe("unattended");
  const wakeTools = f.toolEndpoint(sent.sessionId);
  expect(wakeTools).toBeDefined();
  expect(wakeTools).not.toBe(directTools);
  await f.emit(turn.turn.id, { type: "turn.completed", result: { status: "completed" } });
  expect(f.status(turn.turn.id)).toBe("completed");
  expect(f.hostCalls("retryLater")).toHaveLength(0);
});

test("a subscription event runs unattended in the main folder with the server's body", async () => {
  const f = await started();
  await f.store.mcpConnections.save(
    organizationId,
    { id: "files", name: "Files", transport: "stdio", command: "files-mcp" },
    5,
  );
  await f.store.mcpConnections.setAgent(organizationId, agentId, "files", true, 7);
  const subscriptionId = crypto.randomUUID();
  const session = f.control.session("subscription", subscriptionId);
  const body = `Subscription ${subscriptionId}: task ${crypto.randomUUID()}: status changed by member "Dana"`;
  const event = f.control.item(
    session.id,
    {
      source: "subscription_event",
      subscriptionId,
      activityIds: [crypto.randomUUID()],
      messageIds: [],
      more: 0,
    },
    body,
  );
  const turn = f.control.queueTurn({ session, items: [event] });
  await f.hint();
  const command = f.turnCommand(turn.turn.id);
  expect(command.mode).toBe("unattended");
  expect(command.input.text).toContain('session="subscription" kind="unattended"');
  expect(command.input.text).toContain(
    'source="subscription_event" reason="Subscribed activity" author_kind="system"',
  );
  expect(command.input.text).toContain(
    `>${body}\nYour notes for this subscription (id ${subscriptionId}):\n(none)</item>`,
  );
  expect(f.commands.find((entry) => entry.type === "open")).toMatchObject({
    sessionId: session.id,
    folder: "main",
    mcpServers: [{ id: "files", command: "files-mcp", revision: 5 }],
  });
});

test("only the agent's MCP connections are sent with the open command", async () => {
  const f = await started();
  const server = { id: "files", name: "Files", transport: "stdio" as const, command: "files-mcp" };
  await f.store.mcpConnections.save(organizationId, server, 5);
  await f.store.mcpConnections.save(organizationId, { ...server, id: "unused", name: "Unused" }, 6);
  await f.store.mcpConnections.setAgent(organizationId, agentId, "files", true, 7);
  await f.message();
  expect(f.commands.find((command) => command.type === "open")).toMatchObject({
    mcpServers: [{ id: "files", command: "files-mcp", revision: 5 }],
  });
});

test("background work retains its configured workspace without resuming private native history", async () => {
  const f = await started();
  const workspace = await mkdtemp(join(tmpdir(), "agent-background-"));
  try {
    await f.store.workspaces.set(organizationId, agentId, workspace, 0);
    const sent = await f.message();
    await f.completeWithReply(sent.turnId);
    const item = f.control.item(
      sent.sessionId,
      { source: "self_wake", setInTurnId: sent.turnId },
      "Check back.",
    );
    const turn = f.control.queueTurn({ session: sent.session, items: [item] });
    await f.hint();
    const open = f.commands.filter((command) => command.type === "open").at(-1)!;
    expect(open).toMatchObject({ workspace, requireResume: false });
    expect(open.nativeSessionId).toBeUndefined();
    expect(f.turnCommand(turn.turn.id).mode).toBe("unattended");
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("MCP ordering preserves live input but a connection edit defers it", async () => {
  const f = await started({ capabilities: { steer: true } });
  const connections = f.store.mcpConnections;
  const files = { id: "files", name: "Files", transport: "stdio" as const, command: "files-mcp" };
  const docs = { ...files, id: "docs", name: "Docs", command: "docs-mcp" };
  for (const server of [files, docs]) {
    await connections.save(organizationId, server, 5);
    await connections.setAgent(organizationId, agentId, server.id, true, 7);
  }
  const first = await f.message();
  const forAgent = connections.forAgent;
  connections.forAgent = async (...args) => (await forAgent(...args)).reverse();
  const live = f.ownerItem({ dmReplyTo: first, body: "Use Docs" });
  f.control.waiting.push(live.item);
  await f.hint();
  expect(f.commands.find((command) => command.type === "steer")?.inputId).toBe(live.item.id);

  await connections.save(organizationId, { ...files, command: "new-files-mcp" }, 8);
  const next = f.ownerItem({ dmReplyTo: first, body: "Use updated Files" });
  f.control.waiting.push(next.item);
  await f.hint();
  expect(f.control.waiting.map((item) => item.id)).toEqual([next.item.id]);
});

test("a follow-up waits for the same thread to resume with a newly attached MCP server", async () => {
  const f = await started({ capabilities: { steer: true } });
  const first = await f.message();
  const server = { id: "files", name: "Files", transport: "stdio" as const, command: "files-mcp" };
  await f.store.mcpConnections.save(organizationId, server, 5);
  await f.store.mcpConnections.setAgent(organizationId, agentId, server.id, true, 7);
  const next = f.ownerItem({ dmReplyTo: first, body: "Use Files" });
  f.control.waiting.push(next.item);
  await f.hint();
  await f.hint();
  expect(f.commands.some((command) => command.type === "steer")).toBe(false);
  expect(f.control.waiting.map((item) => item.id)).toEqual([next.item.id]);
  expect(f.hostCalls("receipt").map((call) => call.body)).toEqual([
    {
      turnId: first.turnId,
      attempt: 1,
      receipt: { kind: "item", id: next.item.id, result: "undelivered" },
    },
  ]);

  await f.completeWithReply(first.turnId);
  const queued = f.control.queueTurn({ session: next.session, items: f.control.waiting.splice(0) });
  await f.hint();
  expect(f.turnCommand(queued.turn.id).input.text).toContain("Use Files");
  expect(f.commands.filter((command) => command.type === "open").at(-1)).toMatchObject({
    sessionId: first.sessionId,
    nativeSessionId: "native-1",
  });
  expect(f.nativeContext(first.sessionId)?.mcpServers).toMatchObject([{ command: "files-mcp" }]);
});

test("a new message for the live session is steered, delivered, and read", async () => {
  const f = await started({ capabilities: { steer: true, steerEvidence: true } });
  const sent = await f.message();
  const turn = f.turns()[0]!;
  await f.advance(1_000);
  const next = f.ownerItem({ dmReplyTo: sent, body: "Also this" });
  f.control.waiting.push(next.item);
  await f.hint();
  const steer = f.commands.find((command) => command.type === "steer");
  expect(steer).toMatchObject({
    turnId: turn.turnId,
    generation: turn.generation,
    inputId: next.item.id,
    text: expect.stringContaining("Also this"),
  });
  expect(f.hostCalls("receipt").map((call) => call.body)).toEqual([
    {
      turnId: turn.turnId,
      attempt: 1,
      receipt: { kind: "item", id: next.item.id, result: "delivered" },
    },
  ]);

  await f.emit(turn.turnId, { type: "input.consumed", inputId: next.item.id });
  await f.advance(2_000);
  expect(f.hostCalls("progress").at(-1)!.body).toMatchObject({ consumedItemIds: [next.item.id] });
  await f.completeWithReply(turn.turnId);
  expect(f.status(turn.turnId)).toBe("completed");
  const followUp = await f.message({ dmReplyTo: sent, body: "What's left?" });
  expect(f.turnCommand(followUp.turnId).input.text).not.toContain("Also this");
});

test("a turn start reconciles again only when a cycle ran while it started", async () => {
  const f = await started({ capabilities: { steer: true } });
  const reconciles = () => f.hostCalls("reconcile").length;
  const before = reconciles();
  const sent = await f.message();
  // Only the claim: nothing could wait for the turn while it started.
  expect(reconciles() - before).toBe(1);
  await f.completeWithReply(sent.turnId);

  const opening = deferred<void>();
  f.hooks.command = (command, next) =>
    command.type === "open" ? opening.promise.then(next) : undefined;
  const second = f.ownerItem({ dmReplyTo: sent, body: "Next" });
  const queued = f.control.queueTurn({ session: second.session, items: [second.item] });
  await f.hint();
  const late = f.ownerItem({ dmReplyTo: sent, body: "Also this" });
  f.control.waiting.push(late.item);
  await f.hint();
  expect(f.commands.some((command) => command.type === "steer")).toBe(false);
  opening.resolve();
  await f.settle();
  expect(f.commands.find((command) => command.type === "steer")).toMatchObject({
    turnId: queued.turn.id,
    inputId: late.item.id,
  });
});

test("a background turn is told to wrap up as soon as owner work waits behind it", async () => {
  const f = await started({ capabilities: { steer: true } });
  const routineId = crypto.randomUUID();
  const session = f.control.session("routine", routineId);
  const tick = f.control.item(
    session.id,
    { source: "routine", routineId, revision: 1, scheduledAt: new Date(f.now()).toISOString() },
    "Summarize.",
  );
  const turn = f.control.queueTurn({ session, items: [tick] });
  await f.hint();
  f.control.waiting.push({ ...f.ownerItem().item, sessionId: session.id });
  f.hooks.command = (command) =>
    command.type === "steer" ? Promise.reject(new CodeError("harness-error")) : undefined;
  await f.hint();
  expect(f.hostCalls("progress").map(({ body }) => body)).not.toContainEqual(
    expect.objectContaining({ wrappedUp: true }),
  );
  const notes = async () =>
    (await f.store.events.list(organizationId, turn.turn.id)).filter(
      (event) =>
        event.kind === "note" && event.data.text === "Your owner is waiting. Wrap up and hand off.",
    );
  expect(await notes()).toHaveLength(0);
  f.hooks.command = undefined;
  await f.hint();
  expect(f.commands.find((command) => command.type === "steer")).toMatchObject({
    turnId: turn.turn.id,
    text: "Your owner is waiting. Wrap up and hand off.",
  });
  expect(f.hostCalls("progress").at(-1)!.body).toMatchObject({ wrappedUp: true });
  await f.hint();
  expect(await notes()).toHaveLength(1);
});

test("a slow steer in one agent does not hold up another agent's owner message", async () => {
  const otherId = crypto.randomUUID();
  const f = await started({
    capabilities: { steer: true },
    agents: [agentId, otherId].map((id) => ({
      id,
      organizationId,
      name: id,
      instructions: "",
      harness: "claude",
      enabled: true,
      disabledApps: [],
      home: true,
    })),
  });
  const first = await f.message();
  const second = await f.message({ userAgentId: otherId });
  const slow = f.ownerItem({ dmReplyTo: first });
  const fast = f.ownerItem({ userAgentId: otherId, dmReplyTo: second });
  const gate = Promise.withResolvers<void>();
  f.hooks.command = (command) =>
    command.type === "steer" && command.turnId === first.turnId ? gate.promise : undefined;
  f.control.waiting.push(slow.item, fast.item);
  try {
    await f.hint();
    const receipts = f.hostCalls("receipt").map((call) => call.body);
    expect(receipts).toContainEqual({
      turnId: second.turnId,
      attempt: 1,
      receipt: { kind: "item", id: fast.item.id, result: "delivered" },
    });
    expect(receipts).not.toContainEqual(expect.objectContaining({ turnId: first.turnId }));
  } finally {
    gate.resolve();
    await f.settle();
  }
});

test("two conversations of one agent run in separate native sessions in the shared main folder", async () => {
  const f = await started();
  const first = await f.message();
  const second = await f.message();
  expect(first.sessionId).not.toBe(second.sessionId);
  expect(f.runtime.liveTurnIds()).toEqual(expect.arrayContaining([first.turnId, second.turnId]));
  const opens = f.commands.filter((command) => command.type === "open");
  expect(opens.map((command) => command.folder)).toEqual(["main", "main"]);
  await f.completeWithReply(first.turnId);
  expect(f.runtime.liveTurnIds()).toEqual([second.turnId]);
});

test("a steer refused before delivery puts the message back for the next turn", async () => {
  const f = await started({ capabilities: { steer: true } });
  const sent = await f.message();
  const turn = f.turns()[0]!;
  f.hooks.command = (command) =>
    command.type === "steer" ? Promise.reject(new CodeError("steer-unsupported")) : undefined;
  const next = f.ownerItem({ dmReplyTo: sent });
  f.control.waiting.push(next.item);
  await f.hint();
  expect(f.hostCalls("receipt").at(-1)!.body).toMatchObject({ receipt: { result: "undelivered" } });
  expect(f.control.waiting.map((item) => item.id)).toEqual([next.item.id]);
  await f.completeWithReply(turn.turnId);
  expect(f.status(turn.turnId)).toBe("completed");
});

test("a steer that may have been delivered is reported uncertain and never sent again", async () => {
  const f = await started({ capabilities: { steer: true } });
  const sent = await f.message();
  const turn = f.turns()[0]!;
  f.hooks.command = (command) =>
    command.type === "steer" ? Promise.reject(new CodeError("harness-error")) : undefined;
  const next = f.ownerItem({ dmReplyTo: sent });
  f.control.waiting.push(next.item);
  await f.hint();
  expect(f.hostCalls("receipt").at(-1)!.body).toMatchObject({ receipt: { result: "uncertain" } });
  f.hooks.command = undefined;
  await f.completeWithReply(turn.turnId);
  await f.hint();
  expect(f.commands.filter((command) => command.type === "steer")).toHaveLength(1);
  expect(f.turns()).toHaveLength(1);
});

test("consumption evidence that arrives while the steer command runs still counts", async () => {
  const f = await started({ capabilities: { steer: true, steerEvidence: true } });
  const sent = await f.message();
  const turn = f.turns()[0]!;
  f.hooks.command = (command) => {
    if (command.type !== "steer") return undefined;
    f.runtime.onHarnessEvent({
      type: "input.consumed",
      inputId: command.inputId,
      sessionId: command.sessionId,
      organizationId,
      turnId: turn.turnId,
      generation: turn.generation,
      timestamp: f.now(),
    });
    return Promise.resolve();
  };
  const next = f.ownerItem({ dmReplyTo: sent });
  f.control.waiting.push(next.item);
  await f.hint();
  await f.completeWithReply(turn.turnId);
  expect(f.finished(turn.turnId)?.consumedItemIds).toContain(next.item.id);
  expect(f.status(turn.turnId)).toBe("completed");
});

test("a source hidden before its steer is dropped instead of sent", async () => {
  const f = await started({ capabilities: { steer: true } });
  const sent = await f.message();
  const next = f.ownerItem({ dmReplyTo: sent, visible: false });
  f.control.waiting.push(next.item);
  await f.hint();
  expect(f.commands.some((command) => command.type === "steer")).toBe(false);
  expect(f.hostCalls("receipt").at(-1)!.body).toMatchObject({
    receipt: { result: "inaccessible" },
  });
});

test("a failed delivery receipt is retried without delivering the input twice", async () => {
  const f = await started({ capabilities: { steer: true } });
  const sent = await f.message();
  const next = f.ownerItem({ dmReplyTo: sent });
  f.control.waiting.push(next.item);
  const receipt = f.control.api.receipt.bind(f.control.api);
  let unavailable = true;
  f.control.api.receipt = (...args) =>
    unavailable ? Promise.reject(new TypeError("Network unavailable")) : receipt(...args);
  await f.hint();
  expect(f.commands.filter((command) => command.type === "steer")).toHaveLength(1);
  expect(f.hostCalls("receipt")).toHaveLength(0);
  unavailable = false;
  await f.hint();
  expect(f.hostCalls("receipt").at(-1)!.body).toMatchObject({
    receipt: { kind: "item", id: next.item.id, result: "delivered" },
  });
  expect(f.commands.filter((command) => command.type === "steer")).toHaveLength(1);
  await f.hint();
  expect(f.hostCalls("receipt")).toHaveLength(1);
});

test("a failed inline approval receipt is retried through the same delivery path", async () => {
  const f = await started();
  const sent = await f.message();
  const turn = f.turns()[0]!;
  const proposalId = crypto.randomUUID();
  const result = f.control.item(sent.sessionId, {
    source: "approval_result",
    requestId: proposalId,
    anchorMessageId: null,
  });
  f.control.waiting.push(result);
  const receipt = f.control.api.receipt.bind(f.control.api);
  f.control.api.receipt = () => Promise.reject(new TypeError("Network unavailable"));
  await f.runtime.observeToolCall(
    {
      tool: "delete_records",
      organizationId,
      agentId,
      turn: turn.context,
      input: {},
    },
    { success: true, data: {} },
    { requestId: proposalId },
  );
  expect(result.status).toBe("pending");
  f.control.api.receipt = receipt;
  await f.hint();
  expect(result.status).toBe("consumed");
  expect(f.commands.some((command) => command.type === "steer")).toBe(false);
});

test.each(["interactive", "unattended"] as const)(
  "%s held approval decisions never steer into their waiting turn",
  async (kind) => {
    const f = await started({ capabilities: { steer: true } });
    if (kind === "interactive") await f.message();
    else {
      const session = f.control.session("dm", crypto.randomUUID());
      const item = f.control.item(
        session.id,
        { source: "self_wake", setInTurnId: crypto.randomUUID() },
        "Continue the work.",
      );
      f.control.queueTurn({ session, items: [item] });
      await f.hint();
    }
    const turn = f.turns()[0]!;
    const call = {
      tool: "delete_records" as const,
      organizationId,
      agentId,
      turn: turn.context,
      input: {},
    };
    const proposalId = crypto.randomUUID();
    const release = f.runtime.awaitApproval(call, proposalId)!;
    expect(release).not.toBeNull();
    await f.hint();
    expect(f.hostCalls("reconcile").at(-1)!.body).toMatchObject({
      turns: [{ awaitingRequestIds: [proposalId] }],
    });
    await f.runtime.observeToolCall(call, { success: true, data: {} }, { requestId: proposalId });
    release();
    await f.settle();
    expect(f.hostCalls("reconcile").at(-1)!.body).toMatchObject({
      turns: [{ awaitingRequestIds: [proposalId] }],
    });
    expect(f.runtime.awaitApproval({ ...call, turn: { ...turn.context, attempt: 2 } }, "x")).toBe(
      null,
    );
    expect(f.runtime.awaitApproval({ ...call, organizationId: "other-org" }, "x")).toBe(null);
    expect(f.runtime.awaitApproval({ ...call, agentId: crypto.randomUUID() }, "x")).toBe(null);
  },
);

test("a decision that a held call returned is consumed at the server, so it starts no later turn", async () => {
  const f = await started();
  const sent = await f.message();
  const turn = f.turns()[0]!;
  const call = {
    tool: "delete_records" as const,
    organizationId,
    agentId,
    turn: turn.context,
    input: {},
  };
  const proposalId = crypto.randomUUID();
  const result = f.control.item(sent.sessionId, {
    source: "approval_result",
    requestId: proposalId,
    anchorMessageId: null,
  });
  f.control.waiting.push(result);
  const release = f.runtime.awaitApproval(call, proposalId)!;
  await f.runtime.observeToolCall(call, { success: true, data: {} }, { requestId: proposalId });
  release();
  await f.settle();
  expect(f.hostCalls("receipt").at(-1)!.body).toMatchObject({
    receipt: { kind: "approval", id: proposalId },
  });
  expect(result.status).toBe("consumed");
  await f.completeWithReply(turn.turnId);
  expect(f.finished(turn.turnId)?.decidedRequestIds).toEqual([proposalId]);
  expect(f.control.waiting).toEqual([]);
});

test("an approval result from another attempt is not attributed to the running attempt", async () => {
  const f = await started();
  await f.message();
  const turn = f.turns()[0]!;
  await f.runtime.observeToolCall(
    {
      tool: "delete_records",
      organizationId,
      agentId,
      turn: { ...turn.context, attempt: 2 },
      input: {},
    },
    { success: true, data: {} },
    { requestId: crypto.randomUUID() },
  );
  expect(f.hostCalls("receipt")).toEqual([]);
  await f.completeWithReply(turn.turnId);
  expect(f.finished(turn.turnId)?.decidedRequestIds).toBeUndefined();
});

test.each(["interactive", "unattended"] as const)(
  "%s blocking requests reach the owner and expire as a denial",
  async (kind) => {
    const f = await started();
    if (kind === "interactive") await f.message();
    else {
      const session = f.control.session("subscription", crypto.randomUUID());
      const item = f.control.item(
        session.id,
        {
          source: "subscription_event",
          subscriptionId: crypto.randomUUID(),
          activityIds: [],
          messageIds: [],
          more: 0,
        },
        "Check for changes.",
      );
      f.control.queueTurn({ session, items: [item] });
      await f.hint();
    }
    const turn = f.turns()[0]!;
    await f.emit(turn.turnId, {
      type: "request.opened",
      requestId: "n1",
      kind: "permission",
      payload: permissionRequest,
    });
    const opened = f.requestPosts.find((post) => post.method === "openRequest")!.body;
    expect(opened).toMatchObject({ turnId: turn.turnId, nativeRequestId: "n1", mode: "blocking" });
    expect(opened).not.toHaveProperty("userAgentId");
    expect(f.status(turn.turnId)).toBe("waiting");

    f.answer({
      requestId: "server-1",
      userAgentId: agentId,
      turnId: turn.turnId,
      nativeRequestId: "n1",
      response: { type: "approval", optionId: "allow" },
    });
    await f.hint();
    expect(f.commands.at(-1)).toMatchObject({
      type: "respond",
      requestId: "n1",
      response: { type: "approval", optionId: "allow" },
    });
    expect(f.status(turn.turnId)).toBe("running");

    await f.emit(turn.turnId, {
      type: "request.opened",
      requestId: "n2",
      kind: "permission",
      payload: permissionRequest,
    });
    await f.advance(10 * 60_000);
    expect(f.commands.at(-1)).toMatchObject({
      type: "respond",
      requestId: "n2",
      response: { type: "approval", optionId: "deny" },
    });
    expect(f.closedRequests).toEqual(["delivered", "expired"]);
    await f.emit(turn.turnId, {
      type: "request.opened",
      requestId: "question",
      kind: "input",
      payload: {
        type: "questions",
        title: "Which name?",
        questions: [
          {
            id: "name",
            header: "Name",
            question: "Name",
            options: [],
            multiSelect: false,
            allowCustom: true,
          },
        ],
      },
    });
    expect(
      f.requestPosts.filter((post) => post.method === "openRequest").at(-1)?.body,
    ).toMatchObject({
      turnId: turn.turnId,
      nativeRequestId: "question",
      kind: "question",
    });
    f.answer({
      requestId: "server-3",
      userAgentId: agentId,
      turnId: turn.turnId,
      nativeRequestId: "question",
      response: { type: "questions", answers: { name: ["Ada"] } },
    });
    await f.hint();
    expect(f.commands.at(-1)).toMatchObject({
      type: "respond",
      requestId: "question",
      response: { type: "questions", answers: { name: ["Ada"] } },
    });
    const beforeSecret = f.requestPosts.filter((post) => post.method === "openRequest").length;
    await f.emit(turn.turnId, {
      type: "request.opened",
      requestId: "secret",
      kind: "input",
      payload: { type: "unsupported", reason: "secret" },
    });
    expect(f.commands.at(-1)).toMatchObject({
      type: "respond",
      requestId: "secret",
      response: null,
    });
    expect(f.requestPosts.filter((post) => post.method === "openRequest")).toHaveLength(
      beforeSecret,
    );
    expect(await f.runtime.turnEvents(turn.turnId)).toContainEqual(
      expect.objectContaining({
        kind: "error",
        data: {
          code: "secret_request",
          message: "The agent asked for a secret. Substrate does not collect secrets.",
        },
      }),
    );
  },
);

test("a blocking request that the server cannot open is denied at once", async () => {
  const f = await started();
  await f.message();
  const turn = f.turns()[0]!;
  f.outage.openRequest = true;
  await f.emit(turn.turnId, {
    type: "request.opened",
    requestId: "n1",
    kind: "permission",
    payload: permissionRequest,
  });
  expect(f.commands.at(-1)).toMatchObject({
    type: "respond",
    requestId: "n1",
    response: { type: "approval", optionId: "deny" },
  });
  expect(f.status(turn.turnId)).toBe("running");
});

test("Antigravity blocks for workspace MCP approval and routes interaction choices as questions", async () => {
  const f = await started({
    agents: [
      {
        id: agentId,
        organizationId,
        name: "Scout",
        instructions: "",
        harness: "antigravity",
        enabled: true,
        disabledApps: [],
        home: true,
      },
    ],
  });
  await f.message();
  const turn = f.turns()[0]!;
  await f.emit(turn.turnId, {
    type: "request.opened",
    requestId: "mcp",
    kind: "permission",
    payload: {
      ...permissionRequest,
      title: "MCP Tool list_projects",
      detail: "Server: workspace\nTool: list_projects\nArguments: {}",
    },
  });
  const lastOpened = () =>
    f.requestPosts.filter((post) => post.method === "openRequest").at(-1)?.body;
  expect(lastOpened()).toMatchObject({
    kind: "permission",
    mode: "blocking",
    payload: {
      type: "approval",
      detail: "Server: workspace\nTool: list_projects\nArguments: {}",
    },
  });
  expect(f.status(turn.turnId)).toBe("waiting");
  expect(f.commands.filter((command) => command.type === "respond")).toHaveLength(0);
  f.answer({
    requestId: "server-1",
    userAgentId: agentId,
    turnId: turn.turnId,
    nativeRequestId: "mcp",
    response: { type: "approval", optionId: "allow" },
  });
  await f.hint();
  expect(f.commands.at(-1)).toMatchObject({
    type: "respond",
    requestId: "mcp",
    response: { type: "approval", optionId: "allow" },
  });

  await f.emit(turn.turnId, {
    type: "request.opened",
    requestId: "choice",
    kind: "permission",
    payload: {
      type: "questions",
      title: "The agent has a question",
      questions: [
        {
          id: "interaction_123",
          header: "Question",
          question: "Which result label?",
          options: [{ label: "Verified", description: "" }],
          multiSelect: false,
          allowCustom: false,
        },
      ],
    },
  });
  expect(lastOpened()).toMatchObject({
    kind: "question",
    mode: "blocking",
    payload: {
      type: "questions",
      questions: [{ id: "interaction_123", question: "Which result label?" }],
    },
  });
  expect(f.status(turn.turnId)).toBe("waiting");
  f.answer({
    requestId: "server-2",
    userAgentId: agentId,
    turnId: turn.turnId,
    nativeRequestId: "choice",
    response: { type: "questions", answers: { interaction_123: ["Verified"] } },
  });
  await f.hint();
  expect(f.commands.at(-1)).toMatchObject({
    type: "respond",
    requestId: "choice",
    response: { type: "questions", answers: { interaction_123: ["Verified"] } },
  });
  expect(f.closedRequests).toEqual(["delivered", "delivered"]);
});

test("local tools reject calls that do not come from the live attempt of the named turn", async () => {
  const f = await started();
  const sent = await f.message();
  const turn = f.turns()[0]!;
  const input = { objectives: "Ship it.", openWork: "", references: [] };
  const call = (overrides: Partial<LocalToolRequest>) =>
    f.runtime.handleLocalTool({
      tool: "save_handoff",
      organizationId,
      agentId,
      sessionId: sent.sessionId,
      turn: turn.context,
      input,
      ...overrides,
    });
  for (const forged of [
    { turn: { turnId: crypto.randomUUID(), attempt: 1 } },
    { turn: { ...turn.context, attempt: 2 } },
    { sessionId: crypto.randomUUID() },
    { agentId: crypto.randomUUID() },
    { organizationId: "org-2" },
  ])
    expect(await call(forged)).toMatchObject({ success: false, error: { code: "FORBIDDEN" } });
  expect(await call({})).toEqual({ success: true, data: { saved: true } });
  expect(await f.store.handoffs.get(organizationId, sent.sessionId, 0)).toMatchObject({
    objectives: "Ship it.",
  });

  await f.completeWithReply(turn.turnId);
  expect(await call({})).toMatchObject({ success: false, error: { code: "FORBIDDEN" } });
});

test("transcripts and runs are read only for turns that ran here", async () => {
  const f = await started();
  await f.message();
  const turn = f.turns()[0]!;
  expect(await f.runtime.turnRuns(crypto.randomUUID())).toEqual([]);
  await rejects(f.runtime.turnEvents(crypto.randomUUID()), /Turn not found\./);
  expect(await f.runtime.homedAgents()).toEqual([
    { userAgentId: agentId, liveTurnIds: [turn.turnId] },
  ]);
});

test("transcript progress names only its turn, so the renderer does not reread the agent's memory", async () => {
  const f = await started();
  await f.message();
  const turn = f.turns()[0]!;
  const before = f.changes.length;
  await f.emit(turn.turnId, { type: "item.started", itemId: "i1", itemType: "mcp", title: "a" });
  await f.emit(turn.turnId, {
    type: "item.updated",
    itemId: "i1",
    itemType: "mcp",
    title: "b",
    status: "in_progress",
  });
  await f.emit(turn.turnId, { type: "plan.updated", plan: { id: "p", steps: [] } });
  const progress = f.changes.slice(before);
  expect(progress).toHaveLength(3);
  expect(progress).toEqual(progress.map(() => ({ turnId: turn.turnId })));
});

test("a turn reads its native session's row, with the prefix, only once", async () => {
  const f = await started();
  const fullRow = (statements: string[]) =>
    statements.filter((statement) => /^select .*"native_session_id", "epoch"/.test(statement));
  const start = await f.storeStatements(() => f.message());
  const turn = f.turns()[0]!;
  expect(fullRow(start.statements)).toHaveLength(1);
  // No attempt's input is read back to find the first attempt's memory cursor.
  expect(
    start.statements.filter((s) => s.startsWith("select") && s.includes('"envelope"')),
  ).toEqual([]);
  // A new epoch reads its memory once, and writes its prefix once (setPrefix, not again on open).
  expect(start.statements.filter((s) => s.includes('from "memories"'))).toHaveLength(1);
  expect(
    start.statements.filter((s) => /^update "native_sessions" set .*"prefix"/.test(s)),
  ).toHaveLength(1);
  await f.reply(turn.turnId);
  const end = await f.storeStatements(() =>
    f.emit(turn.turnId, { type: "turn.completed", result: { status: "completed" } }),
  );
  expect(fullRow(end.statements)).toEqual([]);
  // The turn_finished event (4: its number is known) and the turn count with the epoch's state (3).
  expect(end.statements).toHaveLength(7);
  expect(await f.store.nativeSessions.get(organizationId, turn.sessionId)).toMatchObject({
    epochTurns: 1,
    rotation: null,
  });
});

test("a usage update writes nothing locally, and the finished row keeps the last usage", async () => {
  const f = await started();
  await f.message();
  const turn = f.turns()[0]!;
  const update = await f.storeStatements(() =>
    f.emit(turn.turnId, {
      type: "usage.updated",
      usage: { contextUsed: 40, contextWindow: 100 },
    }),
  );
  expect(update.statements).toEqual([]);
  await f.emit(turn.turnId, {
    type: "usage.updated",
    usage: { contextUsed: 50, contextWindow: 100 },
  });
  await f.completeWithReply(turn.turnId);
  const events = await f.runtime.turnEvents(turn.turnId);
  expect(events.some((event) => event.kind === "usage")).toBe(false);
  expect(events.at(-1)).toMatchObject({
    kind: "turn_finished",
    data: { status: "completed", usage: { contextUsed: 50, contextWindow: 100 } },
  });
});

test.each(["result", "update"] as const)(
  "a default model selection preserves resolved %s usage through the host and local SQLite reads",
  async (source) => {
    const f = await started({ model: "default", capabilities: { usage: true } });
    const sent = await f.message();
    expect(f.nativeContext(sent.sessionId)?.model).toBe("default");
    const usage = {
      model: "claude-sonnet-4-6",
      totalTokens: 140,
      inputTokens: 100,
      outputTokens: 40,
      cachedInputTokens: 30,
      cachedWriteTokens: 10,
      reasoningTokens: 5,
      modelUsage: [
        {
          model: "claude-sonnet-4-6",
          inputTokens: 120,
          outputTokens: 40,
          cachedInputTokens: 30,
          cachedWriteTokens: 10,
          reasoningTokens: 5,
        },
      ],
    };
    if (source === "update") await f.emit(sent.turnId, { type: "usage.updated", usage });
    else
      await f.emit(sent.turnId, {
        type: "usage.updated",
        usage: { totalTokens: 1, inputTokens: 1, outputTokens: 0 },
      });
    await f.reply(sent.turnId);
    await f.emit(sent.turnId, {
      type: "turn.completed",
      result: { status: "completed", ...(source === "result" && { usage }) },
    });
    expect(await f.store.events.ofKinds(organizationId, sent.turnId, ["turn_finished"])).toEqual([
      expect.objectContaining({
        data: { status: "completed", outcome: "replied", harness: "claude", usage },
      }),
    ]);
    expect(await f.store.events.usage(organizationId, f.now(), f.now() + 1)).toEqual([
      { createdAt: f.now(), userAgentId: agentId, harness: "claude", usage },
    ]);
    expect(f.finished(sent.turnId)?.usage).toEqual(usage);
  },
);

test("finished attempts retain their execution harness after a switch and restart", async () => {
  const f = await started();
  const first = await f.message();
  await f.completeWithReply(first.turnId);
  f.catalog[0]!.harness = "codex";
  await f.restart();
  const second = await f.message({ dmReplyTo: first });
  await f.completeWithReply(second.turnId);
  expect(second.sessionId).toBe(first.sessionId);
  expect(await f.store.nativeSessions.get(organizationId, first.sessionId)).toMatchObject({
    harness: "codex",
    epoch: 1,
  });
  for (const [sent, harness] of [
    [first, "claude"],
    [second, "codex"],
  ] as const)
    expect(
      (await f.store.events.ofKinds(organizationId, sent.turnId, ["turn_finished"]))[0],
    ).toMatchObject({ data: { harness } });
  expect(
    (await f.store.events.usage(organizationId, 0, f.now() + 1)).map((row) => row.harness),
  ).toEqual(["claude", "codex"]);
  expect(f.finished(second.turnId)).not.toHaveProperty("harness");
});

test("a finish records the opened harness, not a changed catalog or rotated session", async () => {
  const f = await started();
  // The worker still runs Claude while the catalog now asks for Codex.
  f.catalog[0]!.harness = "codex";
  const sent = await f.message();
  await f.store.nativeSessions.ensure(
    organizationId,
    { sessionId: sent.sessionId, userAgentId: agentId, harness: "antigravity" },
    f.now(),
  );
  await f.completeWithReply(sent.turnId);
  expect(
    (await f.store.events.ofKinds(organizationId, sent.turnId, ["turn_finished"]))[0],
  ).toMatchObject({ data: { harness: "claude" } });
  expect(await f.store.events.usage(organizationId, 0, f.now() + 1)).toEqual([
    { createdAt: f.now(), userAgentId: agentId, harness: "claude" },
  ]);
});

test("a transcript page is one store transaction that never reads the attempt's input", async () => {
  const f = await started();
  await f.message();
  const turn = f.turns()[0]!;
  const page = await f.storeStatements(() => f.runtime.turnEvents(turn.turnId));
  expect(page.result.map((event) => event.kind)).toEqual(["turn_started"]);
  // BEGIN, the event page and COMMIT.
  expect(page.statements).toHaveLength(3);
  const after = await f.storeStatements(() => f.runtime.turnEvents(turn.turnId, 1));
  expect(after.result).toEqual([]);
  for (const statement of [...page.statements, ...after.statements])
    expect(statement).not.toContain("envelope");
});

test("an idle host with live realtime reconciles when queued work is due and on a slow backstop", async () => {
  const f = await started();
  f.realtime.live = true;
  const reconciles = () => f.hostCalls("reconcile").length;
  f.control.queue.nextAvailableAt = new Date(f.now() + 90_000).toISOString();
  f.runtime.hint();
  await f.advance(300);
  const before = reconciles();
  f.control.queue.nextAvailableAt = null;
  for (let tick = 0; tick < 2; tick++) {
    await f.advance(29_900);
    await f.tick();
  }
  expect(reconciles()).toBe(before);
  // The item became available: one reconciliation at its time.
  await f.advance(30_000);
  expect(reconciles()).toBe(before + 1);
  for (let tick = 0; tick < 9; tick++) {
    await f.advance(30_000);
    await f.tick();
  }
  expect(reconciles()).toBe(before + 1);
  // Five minutes after the last reconciliation, the backstop runs.
  await f.advance(30_000);
  await f.tick();
  expect(reconciles()).toBe(before + 2);
  // Without realtime, the regular cycle runs again.
  f.realtime.live = false;
  await f.advance(30_000);
  await f.tick();
  expect(reconciles()).toBe(before + 3);
});

test("a live turn with live realtime reconciles on a 2-minute backstop, and every 30 s without realtime", async () => {
  const f = await started();
  f.realtime.live = true;
  await f.message();
  const reconciles = () => f.hostCalls("reconcile").length;
  const before = reconciles();
  for (let tick = 0; tick < 3; tick++) {
    await f.advance(30_000);
    await f.tick();
  }
  expect(reconciles()).toBe(before);
  await f.advance(30_000);
  await f.tick();
  expect(reconciles()).toBe(before + 1);
  f.realtime.live = false;
  await f.advance(30_000);
  await f.tick();
  expect(reconciles()).toBe(before + 2);
});

test("an awaited answer is read on the backstop, and every cycle once its request nears expiry", async () => {
  const f = await started();
  f.realtime.live = true;
  await f.message();
  const turn = f.turns()[0]!;
  await f.emit(turn.turnId, {
    type: "request.opened",
    requestId: "n1",
    kind: "permission",
    payload: permissionRequest,
  });
  const reads = () => f.requestPosts.filter((post) => post.method === "requestAnswers").length;
  const before = reads();
  const minute = async () => {
    for (let tick = 0; tick < 2; tick++) {
      await f.advance(30_000);
      await f.tick();
    }
  };
  // 8 minutes before expiry: one read per 2 minutes (was one per 30 s).
  for (let index = 0; index < 8; index++) await minute();
  expect(reads() - before).toBe(4);
  // In the last 2 minutes, every cycle: a lost hint never lets the request expire unread.
  f.answer({
    requestId: "server-1",
    userAgentId: agentId,
    turnId: turn.turnId,
    nativeRequestId: "n1",
    response: { type: "approval", optionId: "allow" },
  });
  await f.advance(30_000);
  await f.tick();
  expect(f.commands.at(-1)).toMatchObject({
    type: "respond",
    requestId: "n1",
    response: { type: "approval", optionId: "allow" },
  });
});

test("native output outside our turns is a note on the session's latest turn", async () => {
  const f = await started();
  const sent = await f.message();
  const turn = f.turns()[0]!;
  await f.completeWithReply(turn.turnId);
  await f.nativeOutput(sent.sessionId, { type: "text", text: "Done in the background." });
  const notes = await f.store.events.ofKinds(organizationId, turn.turnId, ["note"]);
  expect(notes.map((event) => event.data.text)).toEqual(["Done in the background."]);
});

test("a turn the model provider refused needs the owner, with the refusal as its reason", async () => {
  const f = await started();
  await f.message({ body: "Check the repository." });
  const turn = f.turns()[0]!;
  await f.emit(turn.turnId, { type: "text", text: "This request was flagged." });
  const error = "The model provider refused this request.";
  await f.emit(turn.turnId, {
    type: "turn.completed",
    result: { status: "failed", stopReason: "refusal", error },
  });
  expect(f.turns()).toHaveLength(1);
  expect(f.finished(turn.turnId)).toMatchObject({
    status: "needs_attention",
    attentionReason: "refused",
    outcome: null,
    error,
  } satisfies Partial<HostFinish>);
});

test.each(["database is locked", "Failed to execute statement"])(
  "native failure after publication keeps a trace without replay: %s",
  async (error) => {
    const f = await started();
    const { turnId } = await f.message();
    await f.reply(turnId);
    await f.emit(turnId, { type: "turn.completed", result: { status: "failed", error } });
    const finish = f.finished(turnId);
    expect(finish).toMatchObject({
      status: "needs_attention",
      attentionReason: "failed",
    });
    expect(finish?.error).toContain(`Turn ${turnId}, attempt 1.`);
    expect(finish?.error).toContain("Check saved changes before retrying.");
    expect(finish?.error?.includes("locked")).toBe(error.includes("locked"));
    expect((await f.runtime.turnEvents(turnId)).slice(-3)).toMatchObject([
      { kind: "output" },
      { kind: "error", data: { code: "native-storage", message: finish?.error } },
      { kind: "turn_finished", data: { status: "needs_attention" } },
    ]);
    await f.advance(5 * 60_000);
    expect(f.hostCalls("retryLater")).toHaveLength(0);
    expect(f.hostCalls("recover")).toHaveLength(0);
    expect(f.turns()).toHaveLength(1);
  },
);

test("quota failures reach the owner without automatic retry or losing the reset details", async () => {
  const f = await started();
  await f.message();
  const turn = f.turns()[0]!;
  const quotaFailure = { poolId: "plan", meterId: "weekly", resetsAt: "2026-12-18T09:00:00Z" };
  await f.emit(turn.turnId, {
    type: "turn.completed",
    result: { status: "failed", error: "Weekly limit reached", quotaFailure },
  });
  expect(f.finished(turn.turnId)).toMatchObject({ status: "needs_attention", quotaFailure });
  expect(f.turns()).toHaveLength(1);
});

test("quota updates outside a turn report and clear the current owner account state", async () => {
  const f = await started();
  const sent = await f.message();
  await f.completeWithReply(sent.turnId);
  const connectionId = crypto.randomUUID();
  const snapshot = {
    pools: [{ poolId: "plan", meters: [{ meterId: "weekly", usedPercent: 92 }] }],
  };
  await f.nativeOutput(sent.sessionId, { type: "quota.updated", connectionId, snapshot });
  expect(f.hostCalls("quota").at(-1)).toMatchObject({
    body: { connectionId, snapshot },
  });
  await f.nativeOutput(sent.sessionId, { type: "quota.updated", connectionId, snapshot: null });
  expect(f.hostCalls("quota").at(-1)).toMatchObject({
    body: { connectionId, snapshot: null },
  });
});

test("agent notices are kept in the transcript, and warnings show as errors", async () => {
  const f = await started();
  await f.message();
  const turn = f.turns()[0]!;
  await f.emit(turn.turnId, { type: "notice", severity: "info", message: "Indexed the workspace" });
  await f.emit(turn.turnId, { type: "notice", severity: "warning", message: "Model fallback" });
  const events = await f.store.events.ofKinds(organizationId, turn.turnId, ["note", "error"]);
  expect(events.map((event) => [event.kind, event.data])).toEqual([
    ["note", { text: "Indexed the workspace" }],
    ["error", { code: "notice", message: "Model fallback" }],
  ]);
});

test("a silent parent gets one chance to collect delegated work in the same attempt", async () => {
  const f = await started();
  const sent = await f.message();
  const turn = f.turns()[0]!;
  await f.emit(sent.turnId, { type: "turn.completed", result: { status: "completed" } });
  expect(f.finished(sent.turnId)).toBeUndefined();
  expect(f.turns()[1]).toMatchObject({ turnId: sent.turnId, context: turn.context });
  expect(f.turns()[1]!.input.text).toContain("subagent");
  await f.reply(sent.turnId);
  await f.emit(sent.turnId, { type: "turn.completed", result: { status: "completed" } });
  expect(f.finished(sent.turnId)?.outcome).toBe("replied");
  expect(f.turns()).toHaveLength(2);
});

test("creating a record does not count as answering the owner", async () => {
  const f = await started();
  const sent = await f.message({ body: "Create a folder for reports." });
  const id = crypto.randomUUID();
  await f.runtime.observeToolCall(
    {
      organizationId,
      agentId,
      turn: f.turns()[0]!.context,
      tool: "create_folders",
      input: { requestId: crypto.randomUUID(), name: "Reports", returning: "ids" },
    },
    {
      success: true,
      data: { records: [], recordIds: [id] },
    },
  );
  await f.emit(sent.turnId, { type: "turn.completed", result: { status: "completed" } });
  const outputs = await f.store.events.ofKinds(organizationId, sent.turnId, ["output"]);
  expect(outputs.map((event) => event.data)).toMatchObject([{ kind: "record", id }]);
  expect(f.finished(sent.turnId)).toBeUndefined();
  await f.completeWithReply(sent.turnId);
  expect(f.finished(sent.turnId)?.outcome).toBe("replied");
});

test("an explicit top-level answer in the owner's channel finishes without a duplicate reply", async () => {
  const f = await started();
  const sent = await f.message({ threadId: crypto.randomUUID() });
  await f.runtime.observeToolCall(
    {
      organizationId,
      agentId,
      turn: { turnId: sent.turnId, attempt: 1 },
      tool: "reply",
      input: { requestId: crypto.randomUUID(), body: "Added Cookout", topLevel: true },
    },
    {
      success: true,
      data: {
        messageId: crypto.randomUUID(),
        conversationId: sent.conversationId,
        threadId: null,
        questionId: null,
        createdAt: new Date().toISOString(),
      },
    },
  );
  await f.emit(sent.turnId, { type: "turn.completed", result: { status: "completed" } });
  expect(f.finished(sent.turnId)).toMatchObject({ status: "completed", outcome: "replied" });
  expect(f.turns()).toHaveLength(1);
});

test("publishing in another channel still requires confirmation in the owner's thread", async () => {
  const f = await started();
  const sent = await f.message({ threadId: crypto.randomUUID() });
  await f.reply(sent.turnId, { conversationId: crypto.randomUUID(), threadId: null });
  await f.emit(sent.turnId, { type: "turn.completed", result: { status: "completed" } });
  expect(f.finished(sent.turnId)).toBeUndefined();
  expect(f.turnCommand(sent.turnId).input.text).toContain("do not duplicate the publication");
  await f.completeWithReply(sent.turnId);
  expect(f.finished(sent.turnId)?.outcome).toBe("replied");
});

test("a message in another thread does not answer the owner's request", async () => {
  const f = await started();
  const sent = await f.message({ threadId: crypto.randomUUID() });
  await f.reply(sent.turnId, {
    conversationId: sent.conversationId,
    threadId: crypto.randomUUID(),
  });
  await f.emit(sent.turnId, { type: "turn.completed", result: { status: "completed" } });
  expect(f.finished(sent.turnId)).toBeUndefined();
  await f.reply(sent.turnId);
  await f.emit(sent.turnId, { type: "turn.completed", result: { status: "completed" } });
  expect(f.finished(sent.turnId)?.outcome).toBe("replied");
});

test("a stalled recovery ends with a visible failure and releases the native session", async () => {
  const f = await started();
  const sent = await f.message();
  await f.emit(sent.turnId, { type: "turn.completed", result: { status: "completed" } });
  await f.advance(10 * 60_000);
  expect(f.finished(sent.turnId)).toMatchObject({ status: "needs_attention", outcome: null });
  expect(f.nativeSessions()).not.toContain(sent.sessionId);
});

test("an owner's turn that ends with text but no reply is asked once to send its answer", async () => {
  const f = await started();
  await f.message({ body: "Who has the most open tasks?" });
  const turn = f.turns()[0]!;
  expect(turn.input.awaitFollowUp).toBe(true);
  expect(turn.input.submissionId).toBe(`${turn.turnId}:1`);
  await f.emit(turn.turnId, { type: "text", text: "Marcus has the most, with 4." });
  await f.emit(turn.turnId, { type: "turn.completed", result: { status: "completed" } });
  expect(f.finished(turn.turnId)).toBeUndefined();
  expect(f.turns()).toHaveLength(2);
  expect(f.turns()[1]).toMatchObject({
    turnId: turn.turnId,
    context: turn.context,
    input: { awaitFollowUp: true, inputIds: turn.input.inputIds },
  });
  expect(f.turns()[1]!.input.submissionId).toBeUndefined();
  expect(f.turns()[1]!.input.text).toContain("send the answer or a confirmed blocker with reply");

  await f.emit(turn.turnId, { type: "turn.completed", result: { status: "completed" } });
  expect(f.turns()).toHaveLength(2);
  expect(f.finished(turn.turnId)).toMatchObject({ status: "needs_attention", outcome: null });
});
