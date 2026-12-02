import type { InboxSource, InboxSourceRef } from "../turns.ts";

const sourceReasons: Record<InboxSource, string> = {
  owner_message: "Owner message",
  answer: "Owner answered a question",
  approval_result: "Owner decided on a proposal",
  routine: "Approved routine",
  helper_task: "Delegated helper work",
  helper_result: "Helper reported back",
  recovery: "Interrupted work resumed",
  epoch: "Context handoff",
  reflect: "Memory review",
  thread_context: "Passive thread update",
  record_event: "Owner assigned responsibility",
  self_wake: "Agent scheduled a follow-up",
  subscription_event: "Subscribed activity",
  subscription_review: "Subscription review",
};

/** Server-owned reasons contain no record names or private message text. */
export function wakeReason(ref: InboxSourceRef): string {
  if (ref.source === "owner_message") {
    if (ref.reason === "mention") return "Owner mentioned the agent";
    if (ref.reason === "direct_message") return "Owner sent a direct message";
  }
  return sourceReasons[ref.source];
}
