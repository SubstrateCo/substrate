import type {
  AgentRequestView,
  AgentWorkItemView,
  AgentWorkTurnView,
} from "@substrate/contracts/agent-work";

import { newest } from "../time";

function add<T>(map: Map<string, T[]>, id: string, value: T) {
  const list = map.get(id);
  if (list) list.push(value);
  else map.set(id, [value]);
}

/** External requests have no turn. Their message keeps the result after the owner answers. */
export function assistantRequestPlacements(
  requests: readonly AgentRequestView[],
  conversationId: string,
) {
  const cards = new Map<string, AgentRequestView[]>();
  for (const request of requests) {
    const { place } = request;
    if (
      request.turnId !== null ||
      place.access !== "visible" ||
      place.conversationId !== conversationId
    )
      continue;
    if (place.anchorMessageId) add(cards, place.anchorMessageId, request);
  }
  return cards;
}

function ownerMessageLookup(
  items: readonly AgentWorkItemView[],
  conversationId: string,
  messageIds?: ReadonlySet<string>,
) {
  type Message = { messageId: string; time: number; index: number };
  let byItem: Map<string, Message> | undefined;
  return (turn: AgentWorkTurnView) => {
    if (!turn.itemIds.length) return null;
    if (!byItem) {
      byItem = new Map<string, Message>();
      for (const [index, item] of items.entries()) {
        const ref = item.sourceRef;
        if (ref?.source !== "owner_message" || ref.conversationId !== conversationId) continue;
        if (messageIds && !messageIds.has(ref.messageId)) continue;
        byItem.set(item.id, { messageId: ref.messageId, time: Date.parse(item.createdAt), index });
      }
    }
    let best: Message | undefined;
    for (const id of turn.itemIds) {
      const entry = byItem.get(id);
      if (!entry) continue;
      if (!best || entry.time > best.time || (entry.time === best.time && entry.index < best.index))
        best = entry;
    }
    return best?.messageId ?? null;
  };
}

function turnAnchor(
  turn: AgentWorkTurnView,
  conversationId: string,
  turns: ReadonlyMap<string, AgentWorkTurnView>,
  ownerMessage: (turn: AgentWorkTurnView) => string | null,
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
    const place = turnAnchor(
      resumed,
      conversationId,
      turns,
      ownerMessage,
      messageIds,
      threadId,
      visited,
    );
    if (place) return place;
  }
  const source = newest(
    turn.sourceMessages.filter(
      (entry) =>
        entry.conversationId === conversationId && (!messageIds || messageIds.has(entry.messageId)),
    ),
  );
  if (source) return source.messageId;
  return ownerMessage(turn);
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

export function turnPlacements(
  turns: readonly AgentWorkTurnView[],
  conversationId: string,
  items: readonly AgentWorkItemView[] = [],
  messageIds?: ReadonlySet<string>,
  threadId?: string | null,
) {
  const byId = new Map(turns.map((turn) => [turn.id, turn]));
  const ownerMessage = ownerMessageLookup(items, conversationId, messageIds);
  const placements = new Map<string, AgentWorkTurnView[]>();
  const anchors = new Map<string, string>();
  const sorted = [...turns].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  for (const turn of sorted) {
    const anchor = turnAnchor(turn, conversationId, byId, ownerMessage, messageIds, threadId);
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
    if (started.has(item.id) && !item.steered && item.status !== "uncertain") continue;
    add(placements, ref.messageId, item);
  }
  return placements;
}
