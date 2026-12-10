import type {
  AgentRequestView,
  AgentWorkItemView,
  AgentWorkSessionView,
  AgentWorkTurnView,
} from "@substrate/contracts/agent-work";
import { activityThreadId } from "@substrate/contracts/agent-work";

import { isOpenRequest } from "../requests/requests";
import { waits } from "../status";

const newest = <T extends { createdAt: string }>(values: readonly T[]) =>
  values.reduce<T | undefined>(
    (best, value) =>
      !best || Date.parse(value.createdAt) > Date.parse(best.createdAt) ? value : best,
    undefined,
  );

function add<T>(map: Map<string, T[]>, id: string, value: T) {
  const list = map.get(id);
  if (list) list.push(value);
  else map.set(id, [value]);
}

function turnAnchor(
  turn: AgentWorkTurnView,
  conversationId: string,
  turns: ReadonlyMap<string, AgentWorkTurnView>,
  items: readonly AgentWorkItemView[],
  messageIds: ReadonlySet<string> | undefined,
  threadId: string | null | undefined,
  visited: Set<string> = new Set(),
): string | null {
  if (visited.has(turn.id)) return null;
  visited.add(turn.id);
  const outputs = turn.outputs.flatMap((entry) =>
    entry.kind === "message" && entry.conversationId === conversationId ? [entry] : [],
  );
  const inView = outputs.filter((entry) => threadId === undefined || entry.threadId === threadId);
  if (outputs.length && !inView.length) return null;
  const output = newest(inView.filter((entry) => !messageIds || messageIds.has(entry.id)));
  if (output) return output.id;
  const anchor = turn.requestAnchors
    .map((entry) => entry.anchorMessageId)
    .filter((id) => id !== null && (!messageIds || messageIds.has(id)))
    .at(-1);
  if (anchor) return anchor;
  const resumed = turn.resumesTurnId ? turns.get(turn.resumesTurnId) : undefined;
  if (resumed) {
    const place = turnAnchor(resumed, conversationId, turns, items, messageIds, threadId, visited);
    if (place) return place;
  }
  const source = newest(
    turn.sourceMessages.filter(
      (entry) =>
        entry.conversationId === conversationId && (!messageIds || messageIds.has(entry.messageId)),
    ),
  );
  if (source) return source.messageId;
  const input = newest(
    items.filter(
      (item) =>
        turn.itemIds.includes(item.id) &&
        item.sourceRef?.source === "owner_message" &&
        item.sourceRef.conversationId === conversationId &&
        (!messageIds || messageIds.has(item.sourceRef.messageId)),
    ),
  );
  return input?.sourceRef?.source === "owner_message" ? input.sourceRef.messageId : null;
}

export function turnConversation(
  turn: AgentWorkTurnView,
  turns: ReadonlyMap<string, AgentWorkTurnView>,
  visited: Set<string> = new Set(),
): string | undefined {
  if (visited.has(turn.id)) return undefined;
  visited.add(turn.id);
  const output = newest(turn.outputs.filter((entry) => entry.kind === "message"));
  if (output) return output.conversationId;
  const resumed = turn.resumesTurnId ? turns.get(turn.resumesTurnId) : undefined;
  const place = resumed && turnConversation(resumed, turns, visited);
  if (place) return place;
  return newest(turn.sourceMessages)?.conversationId;
}

/** Headers follow the work's actual thread, even when it answers the thread's root message. */
export function turnWorkThread(
  turn: AgentWorkTurnView,
  conversationId: string,
  session: Pick<AgentWorkSessionView, "origin" | "destination"> | undefined,
  items: readonly AgentWorkItemView[] = [],
) {
  const place =
    session?.origin?.conversationId === conversationId ? session.origin : session?.destination;
  const output = newest(
    turn.outputs.filter(
      (entry) => entry.kind === "message" && entry.conversationId === conversationId,
    ),
  );
  const source = newest(
    turn.sourceMessages.filter((entry) => entry.conversationId === conversationId),
  );
  const input = newest(
    items.filter(
      (item) =>
        turn.itemIds.includes(item.id) &&
        item.sourceRef?.source === "owner_message" &&
        item.sourceRef.conversationId === conversationId,
    ),
  );
  return activityThreadId(
    place?.threadId ?? null,
    output?.kind === "message" ? output : null,
    source ?? (input?.sourceRef?.source === "owner_message" ? input.sourceRef : null),
  );
}

export function turnPlacements(
  turns: readonly AgentWorkTurnView[],
  conversationId: string,
  items: readonly AgentWorkItemView[] = [],
  messageIds?: ReadonlySet<string>,
  threadId?: string | null,
) {
  const byId = new Map(turns.map((turn) => [turn.id, turn]));
  const placements = new Map<string, AgentWorkTurnView[]>();
  const anchors = new Map<string, string>();
  const sorted = [...turns].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  for (const turn of sorted) {
    const anchor = turnAnchor(turn, conversationId, byId, items, messageIds, threadId);
    if (!anchor) continue;
    anchors.set(turn.id, anchor);
    add(placements, anchor, turn);
  }
  return { placements, anchors };
}

export function itemPlacements(
  items: readonly AgentWorkItemView[],
  turns: readonly AgentWorkTurnView[],
  conversationId: string,
) {
  const started = new Set(turns.flatMap((turn) => turn.itemIds));
  const placements = new Map<string, AgentWorkItemView[]>();
  for (const item of items) {
    const ref = item.sourceRef;
    if (ref?.source !== "owner_message" || ref.conversationId !== conversationId) continue;
    if (started.has(item.id)) continue;
    add(placements, ref.messageId, item);
  }
  return placements;
}

export function queuedReplyItems(items: readonly AgentWorkItemView[]) {
  const bySession = Map.groupBy(items.filter(waits), (item) => item.sessionId);
  return new Set([...bySession.values()].flatMap((list) => newest(list)?.id ?? []));
}

export function requestPlacements(
  requests: readonly AgentRequestView[],
  turnAnchors: ReadonlyMap<string, string>,
  conversationId: string,
) {
  const cards = new Map<string, AgentRequestView[]>();
  for (const request of requests) {
    const { place } = request;
    // A harness agent's closed request leaves no result here: its turn shows what ran, and the
    // Agents app keeps the history. An external agent has no turns, so its decided request stays
    // as its result, under the message that asked.
    if (!isOpenRequest(request) && request.turnId !== null) continue;
    if (place.access !== "visible" || place.conversationId !== conversationId) continue;
    const anchor =
      place.anchorMessageId ?? (request.turnId ? turnAnchors.get(request.turnId) : undefined);
    if (anchor) add(cards, anchor, request);
  }
  return cards;
}
