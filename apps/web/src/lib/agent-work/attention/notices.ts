import { requestCannotRun } from "../requests/requests";
import type { AttentionEntry } from "./inbox";
import { attentionAgent } from "./inbox";

/**
 * The composer's attention lines, one per agent or assistant. Every request that still needs the
 * owner counts, on screen or not, including one whose only action left is Dismiss, so the count
 * and the label always match the cards that wait. Recovery work leaves the line while its card is
 * in view (`visible`).
 */
export function attentionNotices(entries: readonly AttentionEntry[], visible: ReadonlySet<string>) {
  const groups = Map.groupBy(
    entries.filter((entry) => entry.kind === "request" || !visible.has(entry.id)),
    (entry) => attentionAgent(entry).id,
  );
  return [...groups.values()].map((entries) => ({ agent: attentionAgent(entries[0]!), entries }));
}

/** Where an entry belongs, when it belongs to one conversation the owner can open. */
function entryPlace(entry: AttentionEntry) {
  if (entry.kind === "request")
    return entry.request.place.access === "visible" ? entry.request.place : null;
  if (entry.kind === "turn") return entry.turn.place;
  if (entry.kind === "item") return entry.item.place;
  return null;
}

/**
 * The entries a conversation's composer shows: requests, turns and items of this conversation,
 * of agents and assistants alike, and an agent of this conversation that needs the owner. A
 * thread's composer shows only the requests of that thread.
 */
export function conversationAttention(
  entries: readonly AttentionEntry[],
  conversation: { id: string; agentIds: ReadonlySet<string> },
  threadId: string | null,
) {
  return entries.filter((entry) => {
    if (entry.kind === "agent")
      return threadId === null && conversation.agentIds.has(entry.status.userAgentId);
    const place = entryPlace(entry);
    if (!place || place.conversationId !== conversation.id) return false;
    if (threadId === null) return true;
    return entry.kind === "request" && place.threadId === threadId;
  });
}

export function attentionNoticeLabel(entries: readonly AttentionEntry[]) {
  if (entries.length > 1) return `${entries.length} decisions`;
  // A proposal that can no longer run asks for no approval: the owner only looks and dismisses it.
  if (entries[0]?.kind === "request" && requestCannotRun(entries[0].request)) return "Needs you";
  if (entries[0]?.group === "Questions") return "Needs your answer";
  if (entries[0]?.group === "Approvals") return "Needs your approval";
  return "Needs you";
}
