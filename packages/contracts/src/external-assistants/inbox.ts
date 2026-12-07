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
