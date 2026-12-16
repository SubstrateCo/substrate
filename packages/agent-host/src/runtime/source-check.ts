import { triggerRegistry, type AgentSourcesResult } from "@substrate/contracts/agent-work";
import type { HostItem } from "@substrate/contracts/agent-work/control";

function sourceOf(item: HostItem): string[] {
  const { recheck } = triggerRegistry[item.source];
  const ref = item.sourceRef;
  if (ref.source === "subscription_review") return ref.review?.messageIds ?? [];
  if (ref.source === "thread_context") return ref.messageIds;
  if (
    recheck === "owner_source" &&
    (ref.source === "owner_message" || ref.source === "agent_message")
  )
    return [ref.messageId];
  return [];
}

export function sourceRequest(items: HostItem[]) {
  return items.flatMap(sourceOf);
}

export function inaccessibleItems(items: HostItem[], sources: AgentSourcesResult) {
  const messages = new Set(sources.messages.map((message) => message.id));
  return items.filter(
    (item) =>
      item.sourceRef.source !== "subscription_review" &&
      sourceOf(item).some((messageId) => !messages.has(messageId)),
  );
}
