import type { InboxSource } from "../agent-work/sessions/turns.ts";
import { triggerRegistry } from "../agent-work/triggers/registry.ts";
import { utcTimestamp } from "../timestamps.ts";
import { z } from "zod";

const id = z.uuid();

/** Why an item reached an assistant's inbox. */
export const inboxReasons = [
  "mention",
  "direct_message",
  "record_responsible",
  "subscription",
  "setup_check",
  /** The owner approved or declined a call that waited for approval. */
  "approval_result",
  /** The owner answered a question the assistant asked with reply.ask. */
  "answer",
] as const;
export type InboxReason = (typeof inboxReasons)[number];

/**
 * The agents' trigger that matches each reason; null for a server check that no agent has. Its
 * turn mode decides whether an item of the reason is the owner's own request.
 */
const reasonTriggers: Record<InboxReason, InboxSource | null> = {
  mention: "owner_message",
  direct_message: "owner_message",
  record_responsible: "record_event",
  subscription: "subscription_event",
  setup_check: null,
  approval_result: "approval_result",
  answer: "answer",
};

/**
 * Reasons of items that the owner's own action created. Such an open item is what an interactive
 * turn is for an agent: the owner's request is the approval, and a liveTurnOnly tool may run for it.
 */
export const ownerInboxReasons: readonly InboxReason[] = inboxReasons.filter((reason) => {
  const trigger = reasonTriggers[reason];
  return trigger !== null && triggerRegistry[trigger].turnMode === "interactive";
});

export const inboxStates = ["unhandled", "in_progress", "handled"] as const;
export type InboxState = (typeof inboxStates)[number];

/** What caused the item, as references only. The assistant reads content with get_item_context. */
export const inboxSourceRef = z.strictObject({
  messageId: id.optional(),
  conversationId: id.optional(),
  threadId: id.optional(),
  entityId: id.optional(),
  activityIds: z.array(id).max(50).optional(),
  messageIds: z.array(id).max(50).optional(),
  subscriptionId: id.optional(),
  /** The approval or question request an approval_result or answer item reports. */
  requestId: id.optional(),
});
export type InboxSourceRef = z.infer<typeof inboxSourceRef>;

export const inboxItem = z.object({
  id,
  reason: z.enum(inboxReasons),
  state: z.enum(inboxStates),
  /** Grows with each state change. acknowledge_item compares it. */
  revision: z.number().int(),
  source: inboxSourceRef,
  createdAt: utcTimestamp,
  handledAt: utcTimestamp.nullable(),
});
export type InboxItem = z.output<typeof inboxItem>;
export type InboxItemInput = z.input<typeof inboxItem>;
