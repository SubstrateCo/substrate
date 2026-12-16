import { sessionKeys, wakeDedupeKeys, type InboxSourceRef } from "@substrate/contracts/agent-work";

import {
  decideAdmission,
  type AdmissionDecision,
  type HostTrigger,
  type MessageFacts,
  type MessageTrigger,
  type RecordTrigger,
  type RequestTrigger,
  type ThreadTurnFacts,
} from "./admission";
import { expect, test } from "bun:test";

const agent = { actorId: "a1", organizationId: "o1", userAgentId: "ua1", ownerUserId: "alice" };
const sentAt = new Date("2026-11-01T10:00:00Z");
const message = { id: "m2", conversationId: "c1", threadId: "m1", body: "", createdAt: sentAt };
const owner = { kind: "human" as const, userId: "alice" };
const facts: MessageFacts = {
  agent,
  mentioned: false,
  disabled: [],
  threadTurn: null,
};

const sent = (
  author: MessageTrigger["author"],
  conversationKind: MessageTrigger["conversationKind"],
): MessageTrigger => ({ type: "message", organizationId: "o1", author, message, conversationKind });

const thread = sessionKeys.thread("m1");
const dm = sessionKeys.dm("m1");

const admitted = (
  key: string,
  reason: NonNullable<Extract<InboxSourceRef, { source: "owner_message" }>["reason"]> = "mention",
): AdmissionDecision => ({
  type: "admit",
  source: "owner_message",
  sourceRef: {
    source: "owner_message",
    messageId: "m2",
    conversationId: "c1",
    threadId: "m1",
    reason,
  },
  session: {
    key,
    kind: key === dm ? "dm" : "thread",
    origin: { conversationId: "c1", threadId: "m1" },
  },
  dedupeKey: wakeDedupeKeys.message("m2"),
  body: null,
});

const messageCases: [string, MessageTrigger, Partial<MessageFacts>, AdmissionDecision][] = [
  [
    "the agent's own message never gives it work",
    sent({ kind: "agent", actorEntityId: "a1" }, "dm"),
    { mentioned: true },
    { type: "deny", reason: "own_message" },
  ],
  [
    "another agent never starts work, even when it mentions the agent",
    sent({ kind: "agent", actorEntityId: "a2" }, "dm"),
    { mentioned: true },
    { type: "deny", reason: "agent_author" },
  ],
  [
    "another person never starts work",
    sent({ kind: "human", userId: "bob" }, "dm"),
    { mentioned: true },
    { type: "deny", reason: "not_owner" },
  ],
  [
    "an owner message that does not address the agent",
    sent(owner, "channel"),
    {},
    { type: "deny", reason: "not_triggered" },
  ],
  ["a mention wins over a DM", sent(owner, "dm"), { mentioned: true }, admitted(dm)],
  ["an owner's DM admits work", sent(owner, "dm"), {}, admitted(dm, "direct_message")],
  [
    "an owner's agent DM reply uses the root's private session",
    sent(owner, "agent_dm"),
    {},
    admitted(dm, "direct_message"),
  ],
  [
    "agent replies in an agent DM never start more work",
    sent({ kind: "agent", actorEntityId: "a1" }, "agent_dm"),
    {},
    { type: "deny", reason: "own_message" },
  ],
  [
    "a disabled direct-message trigger stops agent DM work",
    sent(owner, "agent_dm"),
    { disabled: ["direct_message"] },
    { type: "deny", reason: "not_triggered" },
  ],
  [
    "an owner's thread reply does not admit work for an agent that never joined",
    sent(owner, "group"),
    {},
    { type: "deny", reason: "not_triggered" },
  ],
  [
    "a disabled winning kind stops the work without falling back",
    sent(owner, "dm"),
    { mentioned: true, disabled: ["mention"] },
    { type: "deny", reason: "not_triggered" },
  ],
  [
    "a disabled weaker kind does not stop a stronger one",
    sent(owner, "channel"),
    { mentioned: true, disabled: ["thread_reply"] },
    admitted(thread),
  ],
];

for (const [name, trigger, overrides, expected] of messageCases)
  test(`message: ${name}`, () => {
    expect(
      decideAdmission({ type: "message", trigger, facts: { ...facts, ...overrides } }),
    ).toEqual(expected);
  });

test("an unmentioned owner follow-up never wakes an idle agent", () => {
  expect(
    decideAdmission({
      type: "message",
      trigger: sent(owner, "channel"),
      facts,
    }),
  ).toEqual({ type: "deny", reason: "not_triggered" });
});

test("a mention of another agent narrows the follow-up's recipients", () => {
  expect(
    decideAdmission({
      type: "message",
      trigger: {
        ...sent(owner, "channel"),
        message: { ...message, body: "@[agent:00000000-0000-4000-8000-000000000001] check this" },
      },
      facts,
    }),
  ).toEqual({ type: "deny", reason: "not_triggered" });
});

const liveTurn: ThreadTurnFacts = {
  id: "t1",
  kind: "interactive",
  status: "running",
  handoff: false,
  since: new Date(sentAt.getTime() - 60_000),
  passiveBatches: 0,
};

const passive: AdmissionDecision = {
  type: "admit",
  source: "thread_context",
  sourceRef: {
    source: "thread_context",
    messageIds: ["m2"],
    targetTurnId: "t1",
    conversationId: "c1",
    threadId: "m1",
  },
  session: { key: thread, kind: "thread", origin: { conversationId: "c1", threadId: "m1" } },
  dedupeKey: wakeDedupeKeys.threadContext("t1", "m2"),
  body: null,
};

for (const [addressing, reason] of [
  ["decide", "pending_address"],
  ["blocked", "blocked_address"],
] as const)
  test(`${addressing} addressing cannot admit an owner mention, delegation or passive context`, () => {
    for (const author of [owner, { kind: "agent" as const, actorEntityId: "a2" }])
      expect(
        decideAdmission({
          type: "message",
          trigger: sent(author, "channel"),
          facts: {
            ...facts,
            addressing,
            mentioned: true,
            delegation: { ownerUserId: "alice", rootId: "root", senderTurnId: "sender" },
            threadTurn: liveTurn,
          },
        }),
      ).toEqual({ type: "deny", reason });
  });

test("another person's or agent's thread message joins the live interactive thread turn as passive context", () => {
  for (const author of [
    { kind: "human" as const, userId: "bob" },
    { kind: "agent" as const, actorEntityId: "a2" },
  ])
    expect(
      decideAdmission({
        type: "message",
        trigger: sent(author, "channel"),
        facts: { ...facts, mentioned: true, threadTurn: liveTurn },
      }),
    ).toEqual(passive);
});

const passiveCases: [string, Partial<MessageFacts>, Partial<ThreadTurnFacts>][] = [
  ["the turn is unattended", {}, { kind: "unattended" }],
  ["the turn hands its epoch off", {}, { handoff: true }],
  ["the turn is stopping", {}, { status: "stopping" }],
  ["the turn already has 20 batches", {}, { passiveBatches: 20 }],
  ["the turn started 10 minutes ago", {}, { since: new Date(sentAt.getTime() - 10 * 60_000) }],
  ["thread follow-ups are off", { disabled: ["thread_reply"] }, {}],
];

for (const [name, overrides, turn] of passiveCases)
  test(`passive context does not join when ${name}`, () => {
    expect(
      decideAdmission({
        type: "message",
        trigger: sent({ kind: "human", userId: "bob" }, "channel"),
        facts: { ...facts, ...overrides, threadTurn: { ...liveTurn, ...turn } },
      }),
    ).toEqual({ type: "deny", reason: "not_owner" });
  });

test("messages outside a thread, or in a DM, are never passive context", () => {
  for (const [trigger] of [
    [
      {
        ...sent({ kind: "human", userId: "bob" }, "channel"),
        message: { ...message, threadId: null },
      },
    ],
    [sent({ kind: "human", userId: "bob" }, "dm")],
  ] as const)
    expect(
      decideAdmission({ type: "message", trigger, facts: { ...facts, threadTurn: liveTurn } }),
    ).toEqual({ type: "deny", reason: "not_owner" });
});

test("an unmentioned owner follow-up only joins the active turn as passive context", () => {
  expect(
    decideAdmission({
      type: "message",
      trigger: sent(owner, "channel"),
      facts: { ...facts, threadTurn: liveTurn },
    }),
  ).toEqual(passive);
});

const rootId = crypto.randomUUID();
const dmId = crypto.randomUUID();
const request = {
  id: "r1",
  organizationId: "o1",
  userAgentId: "ua1",
  agentActorEntityId: "a1",
  ownerUserId: "alice",
  sessionKey: sessionKeys.thread(rootId),
  anchorMessageId: "m2",
  conversationId: "c1",
};

const requestCases: [RequestTrigger["source"], string][] = [
  ["answer", wakeDedupeKeys.answer("r1")],
  ["approval_result", wakeDedupeKeys.approval("r1")],
];

for (const [source, dedupeKey] of requestCases)
  test(`request: ${source} admits work in the request's session, once per kind`, () => {
    const trigger: RequestTrigger = { type: "request", source, request };
    const place = { conversationId: "c1", threadId: rootId };
    expect(decideAdmission({ type: "request", trigger, facts: { place } })).toEqual({
      type: "admit",
      source,
      sourceRef: { source, requestId: "r1", anchorMessageId: "m2" },
      session: { key: sessionKeys.thread(rootId), kind: "thread", origin: place },
      dedupeKey,
      body: null,
    });
  });

const epoch: HostTrigger = {
  type: "host",
  source: "epoch",
  deviceId: "d1",
  session: { ...request, id: "s1", key: sessionKeys.dm(dmId) },
  fromEpoch: 3,
  body: "Hand off",
};

test("host items are admitted only from the agent's home device", () => {
  expect(decideAdmission({ type: "host", trigger: epoch, facts: { homeDeviceId: "d1" } })).toEqual({
    type: "admit",
    source: "epoch",
    sourceRef: { source: "epoch", fromEpoch: 3 },
    session: { key: sessionKeys.dm(dmId), kind: "dm" },
    dedupeKey: wakeDedupeKeys.epoch("s1", 3),
    body: "Hand off",
  });
  for (const homeDeviceId of ["d2", null])
    expect(decideAdmission({ type: "host", trigger: epoch, facts: { homeDeviceId } })).toEqual({
      type: "deny",
      reason: "not_homed",
    });
  const resume: HostTrigger = {
    ...epoch,
    source: "recovery",
    deviceId: null,
    turn: { id: "t1", attempt: 2 },
  };
  expect(
    decideAdmission({ type: "host", trigger: resume, facts: { homeDeviceId: "d2" } }),
  ).toMatchObject({
    type: "admit",
    source: "recovery",
    dedupeKey: wakeDedupeKeys.recovery("t1", 2),
  });
});

const assigned = (changedBy: RecordTrigger["changedBy"]): RecordTrigger => ({
  type: "record",
  organizationId: "o1",
  entity: { id: "t1", type: "task" },
  activityId: "e1",
  changedBy,
  responsible: agent,
});
const ownerDm = { conversationId: "c1", threadId: null };

test.each([
  [
    "the agent's own change never gives it work",
    assigned({ kind: "agent", actorEntityId: "a1" }),
    { type: "deny", reason: "own_change" },
  ],
  [
    "another agent's change never gives it work",
    assigned({ kind: "agent", actorEntityId: "a2" }),
    { type: "deny", reason: "agent_author" },
  ],
  [
    "another person's change never gives it work",
    assigned({ kind: "human", userId: "bob" }),
    { type: "deny", reason: "not_owner" },
  ],
] satisfies [string, RecordTrigger, AdmissionDecision][])("%s", (_, trigger, decision) => {
  expect(decideAdmission({ type: "record", trigger, facts: { agent, place: ownerDm } })).toEqual(
    decision,
  );
});

test("owner task assignment gets a task session with private results, once per event", () => {
  expect(
    decideAdmission({ type: "record", trigger: assigned(owner), facts: { agent, place: ownerDm } }),
  ).toEqual({
    type: "admit",
    source: "record_event",
    sourceRef: { source: "record_event", entityId: "t1", activityId: "e1" },
    session: { key: "task:t1", kind: "task", origin: ownerDm, destination: ownerDm },
    dedupeKey: wakeDedupeKeys.recordEvent("t1", "e1"),
    body: "Your owner made you the assignee of task t1.",
  });
  expect(
    decideAdmission({ type: "record", trigger: assigned(owner), facts: { agent, place: null } }),
  ).toEqual({ type: "deny", reason: "invalid_session" });
});

test("a locked workspace admits no work, not even from the owner or a routine", () => {
  const routine = {
    type: "routine" as const,
    trigger: {
      type: "routine" as const,
      agent: { ...agent, agentActorEntityId: "a1" },
      routine: { id: "r1", revision: 1, prompt: "Report", destination: ownerDm },
      scheduledAt: sentAt.toISOString(),
    },
  };
  const ownerMessage = { type: "message" as const, trigger: sent(owner, "dm"), facts };
  expect(decideAdmission(routine).type).toBe("admit");
  expect(decideAdmission(ownerMessage).type).toBe("admit");
  for (const input of [routine, ownerMessage])
    expect(decideAdmission({ ...input, locked: true })).toEqual({
      type: "deny",
      reason: "billing_required",
    });
});
