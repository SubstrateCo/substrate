import { triggerRegistry } from "@substrate/contracts/agent-work";
import type { HostItem } from "@substrate/contracts/agent-work/control";

function requiredMessageIds({ source, sourceRef: ref }: HostItem): string[] {
  if (ref.source === "thread_context") return ref.messageIds;
  return "messageId" in ref && triggerRegistry[source].recheck === "owner_source"
    ? [ref.messageId]
    : [];
}

export function sourceRequest(items: HostItem[]) {
  const ids = items.flatMap((item) =>
    item.sourceRef.source === "subscription_review"
      ? (item.sourceRef.review?.messageIds ?? [])
      : requiredMessageIds(item),
  );
  return [...new Set(ids)];
}

export function inaccessibleItems(items: HostItem[], messages: ReadonlyMap<string, unknown>) {
  return items.filter((item) => requiredMessageIds(item).some((id) => !messages.has(id)));
}
