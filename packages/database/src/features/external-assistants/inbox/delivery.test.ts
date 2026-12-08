import type { ConversationKind } from "@substrate/contracts/messaging/input";

import type { MessageTrigger, RecordTrigger } from "../../agent-work/admission/admission";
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

test("work the rule denies delivers nothing, with the rule's reason", () => {
  expect(
    decideExternalDelivery(
      messageInput({ author: { kind: "human", userId: "bob" }, mentioned: true }),
    ),
  ).toEqual({ type: "deny", reason: "not_owner" });
  expect(decideExternalDelivery(messageInput({ conversationKind: "channel" }))).toEqual({
    type: "deny",
    reason: "not_triggered",
  });
});

test("the owner making the assistant responsible delivers one item per change, also while it is off", () => {
  const record = (changedBy: RecordTrigger["changedBy"]) =>
    decideExternalDelivery({
      type: "record",
      trigger: {
        type: "record",
        organizationId: "org",
        entity: { id: "t1", type: "task" },
        activityId: "e1",
        changedBy,
        responsible: {
          actorId: "actor-1",
          organizationId: "org",
          userAgentId: "a1",
          ownerUserId: "alice",
        },
      },
      facts: { assistant: { ...assistant, enabled: false } },
    });
  expect(record({ kind: "human", userId: "alice" })).toEqual({
    type: "deliver",
    reason: "record_responsible",
    sourceRef: { entityId: "t1", activityIds: ["e1"] },
    dedupeKey: "record:t1:e1",
  });
  expect(record({ kind: "agent", actorEntityId: "actor-1" })).toEqual({
    type: "deny",
    reason: "own_change",
  });
});
