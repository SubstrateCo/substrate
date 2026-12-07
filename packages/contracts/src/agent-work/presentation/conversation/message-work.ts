import type {
  AgentPresenceView,
  AgentRequestView,
  AgentStatusView,
  AgentWorkItemView,
  AgentWorkSessionView,
  AgentWorkTurnView,
} from "../../index";
import { isOpenRequest } from "../requests/requests";
import { queueAhead, turnMood, turnTone } from "../status";
import type { MessageWork } from "./message-work-store";
import { itemPlacements, queuedReplyItems, requestPlacements, turnPlacements } from "./placement";
import { presencePlacements } from "./presence";

function statusIndex(statuses: readonly AgentStatusView[] | undefined) {
  if (!statuses?.length) return undefined;
  const index = new Map<string, AgentStatusView>();
  for (const status of statuses)
    if (!index.has(status.userAgentId)) index.set(status.userAgentId, status);
  return index;
}

/**
 * Where a pane's agent work goes: turns, waiting items, request cards, backlinks and presence by
 * the message they show under, and what each message's slots read. `messageIds` are the messages
 * the pane lists and `threadId` its thread; without them every message and thread counts.
 */
export function conversationMessageWork(input: {
  conversationId: string;
  turns: readonly AgentWorkTurnView[];
  items: readonly AgentWorkItemView[];
  requests: readonly AgentRequestView[];
  sessions: readonly AgentWorkSessionView[];
  presence: readonly AgentPresenceView[];
  statuses: readonly AgentStatusView[] | undefined;
  name: (agentId: string) => string;
  messageIds?: ReadonlySet<string>;
  threadId?: string | null;
}) {
  const { conversationId, turns, items, requests, presence, messageIds, threadId, name } = input;
  const sessions = new Map(input.sessions.map((session) => [session.id, session]));
  const statusByAgent = statusIndex(input.statuses);
  const { placements, anchors } = turnPlacements(
    turns,
    conversationId,
    items,
    messageIds,
    threadId,
  );
  const waitingItems = itemPlacements(items, turns, conversationId);
  const { cards, backlinks } = requestPlacements(requests, anchors, conversationId);
  const agentOf = (item: AgentWorkItemView) => sessions.get(item.sessionId)?.userAgentId ?? "";
  const openRequests = new Map<string, AgentRequestView>();
  for (const request of requests)
    if (isOpenRequest(request) && !openRequests.has(request.turnId))
      openRequests.set(request.turnId, request);
  const openRequest = (turnId: string) => openRequests.get(turnId);
  const outputs = new Set(
    turns.flatMap((turn) =>
      turn.outputs.flatMap((entry) => (entry.kind === "message" ? [entry.id] : [])),
    ),
  );
  const itemsByAgent = new Map<string, AgentWorkItemView[]>();
  const uncertainIds: string[] = [];
  for (const item of items) {
    if (item.status === "uncertain") uncertainIds.push(item.id);
    const agentId = agentOf(item);
    const list = itemsByAgent.get(agentId);
    if (list) list.push(item);
    else itemsByAgent.set(agentId, [item]);
  }
  /** A turn's uncertain items, which its owner resends or discards. */
  const uncertainItems = (turn: AgentWorkTurnView) => {
    if (turn.attentionReason !== "uncertain_input" || !uncertainIds.length) return undefined;
    const turnItems = new Set(turn.itemIds);
    return uncertainIds.filter((id) => turnItems.has(id));
  };
  const queuedReplies = queuedReplyItems(items);
  const { anchored: presenceAt, unanchored: presenceElsewhere } = presencePlacements(
    presence,
    messageIds,
    threadId,
  );
  /** The turn whose reply this message is. */
  const replyTurn = (messageId: string) =>
    outputs.has(messageId) ? placements.get(messageId)?.at(-1) : undefined;
  const pendingReply = (messageId: string) =>
    !!placements.get(messageId)?.length ||
    presenceAt.has(messageId) ||
    (waitingItems.get(messageId) ?? []).some((item) => queuedReplies.has(item.id));
  /** How a waiting item stands, for its receipt. */
  const itemContext = (item: AgentWorkItemView) => {
    const agentId = agentOf(item);
    const status = statusByAgent?.get(agentId);
    return {
      agentId,
      context: {
        agentName: name(agentId),
        ahead: queueAhead(item, itemsByAgent.get(agentId) ?? []),
        busy: status?.state === "working",
        device: status?.device,
      },
    };
  };
  /**
   * Every value that a message's `work`, `status`, `badge` and `mood` read, so a message whose
   * values did not change keeps its slots as they are.
   */
  const view = (messageId: string, shared: readonly unknown[] = []): MessageWork => {
    const placed = placements.get(messageId) ?? [];
    const turn = replyTurn(messageId);
    return {
      mood: turn ? turnMood(turn, openRequest(turn.id)) : null,
      badge: turn ? turnTone(turn, openRequest(turn.id)) : null,
      status: [...shared, ...placed.flatMap((entry) => [entry, openRequest(entry.id)])],
      work: [
        ...shared,
        ...(backlinks.get(messageId) ?? []),
        ...(waitingItems.get(messageId) ?? []).flatMap((item) => {
          const { context } = itemContext(item);
          return [
            item,
            queuedReplies.has(item.id),
            context.agentName,
            context.ahead,
            context.busy,
            context.device,
          ];
        }),
        ...placed.flatMap((entry) => [
          entry,
          name(entry.userAgentId),
          openRequest(entry.id),
          uncertainItems(entry)?.join(" "),
        ]),
        ...(cards.get(messageId) ?? []),
        ...(presenceAt.get(messageId) ?? []),
      ],
    };
  };
  return {
    sessions,
    statusByAgent,
    placements,
    anchors,
    waitingItems,
    cards,
    backlinks,
    agentOf,
    openRequest,
    uncertainItems,
    queuedReplies,
    presenceAt,
    presenceElsewhere,
    replyTurn,
    pendingReply,
    itemContext,
    view,
    /** The messages with a pending agent reply, one ID per line, sorted. */
    pendingKey: [...new Set([...placements.keys(), ...waitingItems.keys(), ...presenceAt.keys()])]
      .filter(pendingReply)
      .sort()
      .join("\n"),
  };
}
