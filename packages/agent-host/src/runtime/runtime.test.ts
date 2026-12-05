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
  organizationId,
  permissionRequest,
  runtimeFixture,
} from "./test-support.ts";
import { afterEach, expect, test } from "bun:test";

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

test("a claimed turn runs with its server turn context, records its transcript and reports a quiet finish", async () => {
  const f = await started();
  const sent = await f.message({ body: "Status?" });
  const turn = f.turns()[0]!;
  expect(turn).toMatchObject({
    turnId: sent.turnId,
    sessionId: sent.sessionId,
    mode: "interactive",
  });
  expect(turn.context).toEqual({ turnId: sent.turnId, attempt: 1 });
  expect(turn.input.text).toContain(">Status?</item>");
  expect(f.hostCalls("start").map((call) => call.body)).toEqual([
    { attempt: 1, droppedItemIds: [] },
  ]);

  await f.emit(turn.turnId, { type: "turn.started" });
  await f.emit(turn.turnId, {
    type: "item.started",
    itemId: "i1",
    itemType: "mcp",
    title: "search",
  });
  await f.emit(turn.turnId, { type: "item.completed", itemId: "i1", status: "completed" });
  await f.emit(turn.turnId, { type: "turn.completed", result: { status: "completed" } });
  expect((await f.runtime.turnEvents(turn.turnId)).map((event) => event.kind)).toEqual([
    "turn_started",
    "tool_started",
    "tool_completed",
    "turn_finished",
  ]);
  expect(f.finished(turn.turnId)).toMatchObject({
    attempt: 1,
    status: "completed",
    outcome: "silent",
    interruption: null,
  } satisfies Partial<HostFinish>);
  expect(f.status(turn.turnId)).toBe("completed");
  const [run] = await f.runtime.turnRuns(turn.turnId);
  expect(run).toMatchObject({ attempt: 1, sessionId: sent.sessionId, epoch: 0, eventCount: 4 });
  expect(run!.envelope).toBe(turn.input.text);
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
  expect(f.hostCalls("progress").filter((call) => call.turnId === turn.turnId)).toHaveLength(1);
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
  await f.emit(turn.turnId, { type: "turn.completed", result: { status: "completed" } });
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
  expect(f.finished(turn.turnId)).toMatchObject({ status: "completed", outcome: "silent" });
});

test("a reply recorded from the MCP call makes the turn replied", async () => {
  const f = await started();
  const { conversationId } = await f.message();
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
        threadId: null,
        questionId: null,
        createdAt: new Date().toISOString(),
      },
    },
  );
  await f.emit(turn.turnId, { type: "turn.completed", result: { status: "completed" } });
  expect(f.finished(turn.turnId)?.outcome).toBe("replied");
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

test("a thread turn adds only the thread messages its session has not seen", async () => {
  const f = await started();
  const thread = { conversationId: crypto.randomUUID(), threadId: crypto.randomUUID() };
  f.threadReply({ ...thread, body: "Earlier reply" });
  const first = await f.message({ ...thread, body: "First ask" });
  expect(f.turnCommand(first.turnId).input.text).toContain(">Earlier reply</item>");
  await f.emit(first.turnId, { type: "turn.completed", result: { status: "completed" } });

  await f.advance(1_000);
  f.threadReply({ ...thread, body: "Later reply" });
  const second = await f.message({ ...thread, body: "Second ask" });
  const text = f.turnCommand(second.turnId).input.text;
  expect(text).toContain(">Later reply</item>");
  expect(text).toContain(">Second ask</item>");
  expect(text).not.toContain("Earlier reply");
  expect(text).not.toContain("First ask");

  await f.emit(second.turnId, { type: "turn.completed", result: { status: "completed" } });
  await f.store.nativeSessions.rotate(organizationId, second.sessionId, f.now());
  await f.advance(1_000);
  const third = await f.message({ ...thread, body: "Third ask" });
  expect(f.turnCommand(third.turnId).input.text).toContain(">Earlier reply</item>");
});

test("a thread turn reports only its input messages as sources, not thread context", async () => {
  const f = await started();
  const thread = { conversationId: crypto.randomUUID(), threadId: crypto.randomUUID() };
  f.threadReply({ ...thread, body: "Earlier reply" });
  const sent = await f.message({ ...thread, body: "Ask" });
  expect(f.turnCommand(sent.turnId).input.text).toContain(">Earlier reply</item>");
  const reported = f
    .hostCalls("progress")
    .filter((call) => call.turnId === sent.turnId)
    .flatMap(
      // SAFETY: the fixture records each progress call with the host's progress input as its body.
      (call) =>
        (call.body as { sourceMessages?: { messageId: string }[] }).sourceMessages?.map(
          (source) => source.messageId,
        ) ?? [],
    );
  expect(reported).toEqual([sent.messageId]);
});

test("an open session keeps its context across a policy update and reads the update once", async () => {
  const f = await started();
  const first = await f.message();
  await f.emit(first.turnId, { type: "turn.completed", result: { status: "completed" } });
  const before = (await f.store.nativeSessions.get(organizationId, first.sessionId))!;
  await f.store.nativeSessions.setPrefix(
    organizationId,
    first.sessionId,
    { prefix: before.prefix!, policyVersion: POLICY_ROTATE_BELOW, workspace: null },
    f.now(),
  );

  const second = await f.message({ conversationId: first.conversationId });
  for (const update of policyChangesSince(POLICY_ROTATE_BELOW))
    expect(f.turnCommand(second.turnId).input.text).toContain(update.split("\n")[0]!);
  expect(await f.store.nativeSessions.get(organizationId, first.sessionId)).toMatchObject({
    epoch: before.epoch,
    nativeSessionId: before.nativeSessionId,
    prefix: before.prefix,
    policyVersion: POLICY_VERSION,
  });
  await f.emit(second.turnId, { type: "turn.completed", result: { status: "completed" } });

  const third = await f.message({ conversationId: first.conversationId });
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

test("a subscription event runs unattended in the main folder with the server's body", async () => {
  const f = await started();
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

test("a new message for the live session is steered, delivered, and read", async () => {
  const f = await started({ capabilities: { steer: true, steerEvidence: true } });
  const sent = await f.message();
  const turn = f.turns()[0]!;
  const next = f.ownerItem({ conversationId: sent.conversationId, body: "Also this" });
  f.control.waiting.push(next.item);
  await f.hint();
  const steer = f.commands.find((command) => command.type === "steer");
  expect(steer).toMatchObject({
    turnId: turn.turnId,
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
  await f.emit(turn.turnId, { type: "turn.completed", result: { status: "completed" } });
  expect(f.status(turn.turnId)).toBe("completed");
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
  await f.hint();
  expect(f.commands.find((command) => command.type === "steer")).toMatchObject({
    turnId: turn.turn.id,
    text: "Your owner is waiting. Wrap up and hand off.",
  });
  expect(f.hostCalls("progress").at(-1)!.body).toMatchObject({ wrappedUp: true });
});

test("a slow steer in one agent does not hold up another agent's owner message", async () => {
  const otherId = crypto.randomUUID();
  const f = await started({
    capabilities: { steer: true },
    agents: [agentId, otherId].map((id) => ({
      id,
      organizationId,
      name: id,
      harness: "claude",
      enabled: true,
      disabledApps: [],
      home: true,
    })),
  });
  const first = await f.message();
  const second = await f.message({ userAgentId: otherId });
  const slow = f.ownerItem({ conversationId: first.conversationId });
  const fast = f.ownerItem({ userAgentId: otherId, conversationId: second.conversationId });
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
  await f.emit(first.turnId, { type: "turn.completed", result: { status: "completed" } });
  expect(f.runtime.liveTurnIds()).toEqual([second.turnId]);
});

test("a steer refused before delivery puts the message back for the next turn", async () => {
  const f = await started({ capabilities: { steer: true } });
  const sent = await f.message();
  const turn = f.turns()[0]!;
  f.hooks.command = (command) =>
    command.type === "steer" ? Promise.reject(new CodeError("steer-unsupported")) : undefined;
  const next = f.ownerItem({ conversationId: sent.conversationId });
  f.control.waiting.push(next.item);
  await f.hint();
  expect(f.hostCalls("receipt").at(-1)!.body).toMatchObject({ receipt: { result: "undelivered" } });
  expect(f.control.waiting.map((item) => item.id)).toEqual([next.item.id]);
  await f.emit(turn.turnId, { type: "turn.completed", result: { status: "completed" } });
  expect(f.status(turn.turnId)).toBe("completed");
});

test("a steer that may have been delivered is reported uncertain and never sent again", async () => {
  const f = await started({ capabilities: { steer: true } });
  const sent = await f.message();
  const turn = f.turns()[0]!;
  f.hooks.command = (command) =>
    command.type === "steer" ? Promise.reject(new CodeError("harness-error")) : undefined;
  const next = f.ownerItem({ conversationId: sent.conversationId });
  f.control.waiting.push(next.item);
  await f.hint();
  expect(f.hostCalls("receipt").at(-1)!.body).toMatchObject({ receipt: { result: "uncertain" } });
  f.hooks.command = undefined;
  await f.emit(turn.turnId, { type: "turn.completed", result: { status: "completed" } });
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
  const next = f.ownerItem({ conversationId: sent.conversationId });
  f.control.waiting.push(next.item);
  await f.hint();
  await f.emit(turn.turnId, { type: "turn.completed", result: { status: "completed" } });
  expect(f.finished(turn.turnId)?.consumedItemIds).toContain(next.item.id);
  expect(f.status(turn.turnId)).toBe("completed");
});

test("a source hidden before its steer is dropped instead of sent", async () => {
  const f = await started({ capabilities: { steer: true } });
  const sent = await f.message();
  const next = f.ownerItem({ conversationId: sent.conversationId, visible: false });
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
  const next = f.ownerItem({ conversationId: sent.conversationId });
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

test("a decision that a held call waits for, or already returned, never steers into its turn", async () => {
  const f = await started({ capabilities: { steer: true } });
  await f.message();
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
});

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
  await f.emit(turn.turnId, { type: "turn.completed", result: { status: "completed" } });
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
  await f.emit(turn.turnId, { type: "turn.completed", result: { status: "completed" } });
  expect(f.finished(turn.turnId)?.decidedRequestIds).toBeUndefined();
});

test("a blocking request opens on the server for the turn, gets the owner's answer, and expires as a denial", async () => {
  const f = await started();
  await f.message();
  const turn = f.turns()[0]!;
  await f.emit(turn.turnId, { type: "turn.started" });
  await f.emit(turn.turnId, {
    type: "request.opened",
    requestId: "n1",
    kind: "permission",
    data: permissionRequest,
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
  expect(f.commands.at(-1)).toMatchObject({ type: "respond", requestId: "n1", response: "allow" });
  expect(f.status(turn.turnId)).toBe("running");

  await f.emit(turn.turnId, {
    type: "request.opened",
    requestId: "n2",
    kind: "permission",
    data: permissionRequest,
  });
  await f.advance(10 * 60_000);
  expect(f.commands.at(-1)).toMatchObject({ type: "respond", requestId: "n2", response: "deny" });
  expect(f.closedRequests).toEqual(["delivered", "expired"]);
});

test("a blocking request that the server cannot open is denied at once", async () => {
  const f = await started();
  await f.message();
  const turn = f.turns()[0]!;
  f.outage.openRequest = true;
  await f.emit(turn.turnId, {
    type: "request.opened",
    requestId: "n1",
    kind: "permission",
    data: permissionRequest,
  });
  expect(f.commands.at(-1)).toMatchObject({ type: "respond", requestId: "n1", response: "deny" });
  expect(f.status(turn.turnId)).toBe("running");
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

  await f.emit(turn.turnId, { type: "turn.completed", result: { status: "completed" } });
  expect(await call({})).toMatchObject({ success: false, error: { code: "FORBIDDEN" } });
});

test("transcripts and runs are read only for turns that ran here", async () => {
  const f = await started();
  await f.message();
  const turn = f.turns()[0]!;
  expect(await f.runtime.turnRuns(crypto.randomUUID())).toEqual([]);
  expect(f.runtime.turnEvents(crypto.randomUUID())).rejects.toThrow("Turn not found.");
  expect(await f.runtime.homedAgents()).toEqual([
    { userAgentId: agentId, liveTurnIds: [turn.turnId] },
  ]);
});

test("the desktop sends a heartbeat every minute, which keeps its leases", async () => {
  const f = await started();
  const beats = () => f.requestPosts.filter((post) => post.method === "heartbeat").length;
  const before = beats();
  await f.heartbeat();
  expect(beats()).toBe(before + 1);
});

test("native output outside our turns is a note on the session's latest turn", async () => {
  const f = await started();
  const sent = await f.message();
  const turn = f.turns()[0]!;
  await f.emit(turn.turnId, { type: "turn.completed", result: { status: "completed" } });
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

test("an owner's turn that ends with text but no reply is asked once to send its answer", async () => {
  const f = await started();
  await f.message({ body: "Who has the most open tasks?" });
  const turn = f.turns()[0]!;
  await f.emit(turn.turnId, { type: "text", text: "Marcus has the most, with 4." });
  await f.emit(turn.turnId, { type: "turn.completed", result: { status: "completed" } });
  expect(f.finished(turn.turnId)).toBeUndefined();
  expect(f.turns()).toHaveLength(2);
  expect(f.turns()[1]).toMatchObject({ turnId: turn.turnId, context: turn.context });
  expect(f.turns()[1]!.input.text).toContain("send it now with the reply tool");

  await f.emit(turn.turnId, { type: "turn.completed", result: { status: "completed" } });
  expect(f.turns()).toHaveLength(2);
  expect(f.finished(turn.turnId)).toMatchObject({ status: "completed", outcome: "silent" });
});
