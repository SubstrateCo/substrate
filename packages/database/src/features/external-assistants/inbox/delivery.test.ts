import type { ConversationKind } from "@substrate/contracts/messaging/input";

import type { MessageTrigger } from "../../agent-work/admission/admission";
import { decideExternalDelivery, type DeliveryAssistant } from "./delivery";
import { expect, test } from "bun:test";

const assistant: DeliveryAssistant = {
  assistantId: "a1",
  actorId: "actor-1",
  ownerUserId: "alice",
  enabled: true,
  deleted: false,
};
const message = {
  id: "m1",
  conversationId: "c1",
  threadId: null,
  body: "",
  createdAt: new Date("2026-01-01T00:00:00Z"),
};

function messageInput(
  options: {
    author?: MessageTrigger["author"];
    conversationKind?: ConversationKind;
    mentioned?: boolean;
    threadId?: string | null;
    facts?: Partial<DeliveryAssistant>;
  } = {},
) {
  return {
    type: "message" as const,
    trigger: {
      type: "message" as const,
      organizationId: "org",
      author: options.author ?? { kind: "human", userId: "alice" },
      message: { ...message, threadId: options.threadId ?? null },
      conversationKind: options.conversationKind ?? "agent_dm",
    },
    facts: { assistant: { ...assistant, ...options.facts }, mentioned: options.mentioned ?? false },
  };
}

test("the owner's direct message in the assistant's agent DM delivers once per message", () => {
  expect(decideExternalDelivery(messageInput({ threadId: "root" }))).toEqual({
    type: "deliver",
    reason: "direct_message",
    sourceRef: { messageId: "m1", conversationId: "c1", threadId: "root" },
    dedupeKey: "message:m1",
  });
});

test("the owner's mention delivers, and wins over a direct message", () => {
  for (const conversationKind of ["channel", "agent_dm"] as const)
    expect(decideExternalDelivery(messageInput({ conversationKind, mentioned: true }))).toEqual({
      type: "deliver",
      reason: "mention",
      sourceRef: { messageId: "m1", conversationId: "c1" },
      dedupeKey: "message:m1",
    });
});

test("a message outside an agent DM without a mention, also a thread reply, delivers nothing", () => {
  for (const conversationKind of ["channel", "group", "dm", "discussion"] as const)
    expect(decideExternalDelivery(messageInput({ conversationKind, threadId: "root" }))).toEqual({
      type: "deny",
      reason: "not_triggered",
    });
});

test("agents never give an assistant work, including the assistant itself", () => {
  expect(
    decideExternalDelivery(
      messageInput({ author: { kind: "agent", actorEntityId: "actor-1" }, mentioned: true }),
    ),
  ).toEqual({ type: "deny", reason: "own_message" });
  expect(
    decideExternalDelivery(
      messageInput({ author: { kind: "agent", actorEntityId: "actor-2" }, mentioned: true }),
    ),
  ).toEqual({ type: "deny", reason: "agent_author" });
});

test("another person's message delivers nothing", () => {
  expect(
    decideExternalDelivery(
      messageInput({ author: { kind: "human", userId: "bob" }, mentioned: true }),
    ),
  ).toEqual({ type: "deny", reason: "not_owner" });
});

test("a disabled or deleted assistant receives nothing", () => {
  for (const facts of [{ enabled: false }, { deleted: true }])
    expect(decideExternalDelivery(messageInput({ mentioned: true, facts }))).toEqual({
      type: "deny",
      reason: "not_active",
    });
});

test("only the owner making the assistant responsible for a record delivers", () => {
  const record = (changedByUserId: string | null, facts: Partial<DeliveryAssistant> = {}) =>
    decideExternalDelivery({
      type: "record",
      trigger: { organizationId: "org", entityId: "t1", activityId: "e1", changedByUserId },
      facts: { assistant: { ...assistant, ...facts } },
    });
  expect(record("alice")).toEqual({
    type: "deliver",
    reason: "record_responsible",
    sourceRef: { entityId: "t1", activityIds: ["e1"] },
    dedupeKey: "record:t1:e1",
  });
  expect(record("bob")).toEqual({ type: "deny", reason: "not_owner" });
  expect(record(null)).toEqual({ type: "deny", reason: "agent_author" });
  expect(record("alice", { enabled: false })).toEqual({ type: "deny", reason: "not_active" });
});
