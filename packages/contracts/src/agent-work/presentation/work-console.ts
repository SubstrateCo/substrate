import { conversationName } from "../../messaging/conversations/conversations";
import { plainReferenceText } from "../../messaging/references";
import type {
  AgentActivityView,
  AgentQueueWaitReason,
  AgentQueuedWorkView,
  AgentRequestView,
  AgentWorkSessionView,
  AgentWorkTurnView,
} from "../index";
import { hiddenConversation } from "./hidden-records";
import { isOpenRequest } from "./requests/requests";
import { sessionKindLabels, turnLabel, turnTone, type WorkStatus } from "./status";

export type WorkGroup = "Needs you" | "Running" | "Waiting" | "History";
export type WorkEntry =
  | { kind: "turn"; id: string; turn: AgentWorkTurnView; subject: string; group: WorkGroup }
  | { kind: "queue"; id: string; queue: AgentQueuedWorkView; subject: string; group: WorkGroup };

const fallbacks: Record<AgentWorkSessionView["kind"], string> = {
  dm: "Your message",
  thread: "Thread discussion",
  routine: "Scheduled work",
  subscription: "Subscribed record events",
  memory: "Memory review",
};

export function workSubject(text: string | null | undefined, session?: AgentWorkSessionView) {
  if (session && !session.placeVisible) return hiddenConversation;
  if (session?.kind === "memory") return fallbacks.memory;
  const preview =
    text &&
    plainReferenceText(text)
      .replace(/^(?:\[Reference\]\s*)+/, "")
      .replace(/\s+/g, " ")
      .trim();
  return preview || (session ? fallbacks[session.kind] : "Agent work");
}

export function turnEntry(
  turn: AgentWorkTurnView,
  subject: string | undefined,
  session: AgentWorkSessionView | undefined,
  requests: readonly AgentRequestView[],
  history = false,
): WorkEntry {
  const attention =
    turn.status === "needs_attention" ||
    requests.some((request) => request.turnId === turn.id && isOpenRequest(request));
  let group: WorkGroup = "Running";
  if (attention) group = "Needs you";
  if (history) group = "History";
  return {
    kind: "turn",
    id: turn.id,
    turn,
    subject: turn.placeVisible ? workSubject(subject, session) : hiddenConversation,
    group,
  };
}

export function queueEntry(queue: AgentQueuedWorkView, session?: AgentWorkSessionView): WorkEntry {
  return {
    kind: "queue",
    id: queue.items[0]!.id,
    queue,
    subject: workSubject(queue.subject, session),
    group:
      queue.waitReason === "uncertain" || queue.waitReason === "needs_attention"
        ? "Needs you"
        : "Waiting",
  };
}

export const queueReasons: Record<AgentQueueWaitReason, string> = {
  agent_off: "Agent is turned off",
  no_desktop: "No desktop assigned",
  desktop_offline: "Home desktop is offline",
  needs_attention: "Earlier work needs your attention",
  earlier_work: "Waiting for earlier work",
  capacity: "All execution slots on this desktop are occupied",
  scheduled: "Waiting for its start time",
  session_closed: "This session is closed",
  pickup: "Waiting for the desktop to pick this up",
  uncertain: "Message delivery is uncertain",
};

export function queueStatus(queue: AgentQueuedWorkView): WorkStatus {
  return {
    tone:
      queue.waitReason === "uncertain" || queue.waitReason === "needs_attention"
        ? "attention"
        : "idle",
    label: queue.waitReason === "uncertain" ? "Delivery uncertain" : "Waiting",
  };
}

export const entryTime = (entry: WorkEntry) =>
  entry.kind === "turn" ? entry.turn.createdAt : entry.queue.items[0]!.createdAt;

/** A work row's status. Past work that finished with something to show reads "Completed". */
export function workEntryStatus(
  entry: WorkEntry,
  now: number,
  request: AgentRequestView | undefined,
): WorkStatus {
  if (entry.kind === "queue") return queueStatus(entry.queue);
  return {
    tone: turnTone(entry.turn, request),
    label:
      entry.group === "History" &&
      entry.turn.status === "completed" &&
      entry.turn.outcome !== "silent"
        ? "Completed"
        : turnLabel(entry.turn, now, request),
  };
}

/**
 * An agent's work from its activity pages. Current and waiting work come from the first page, and
 * history from the shown page. `all` holds the entries of every loaded page, so a selection made
 * on another page still opens.
 */
export function agentActivityEntries(
  pages: readonly AgentActivityView[],
  pageIndex: number,
  requests: readonly AgentRequestView[],
) {
  const first = pages.at(0);
  const page = pages.at(Math.min(pageIndex, pages.length - 1));
  const sessions = new Map(
    pages.flatMap((entry) => entry.sessions).map((session) => [session.id, session]),
  );
  const current = (first?.currentTurns ?? []).map((turn) =>
    turnEntry(turn, first?.subjects[turn.id], sessions.get(turn.sessionId), requests),
  );
  const waiting = (first?.queue ?? []).map((queue) =>
    queueEntry(queue, sessions.get(queue.sessionId)),
  );
  const history = (page?.turns ?? []).map((turn) =>
    turnEntry(turn, page?.subjects[turn.id], sessions.get(turn.sessionId), requests, true),
  );
  const all = [
    ...current,
    ...waiting,
    ...pages.flatMap((item) =>
      item.turns.map((turn) =>
        turnEntry(turn, item.subjects[turn.id], sessions.get(turn.sessionId), requests, true),
      ),
    ),
  ];
  return { page, sessions, current, waiting, entries: [...current, ...waiting, ...history], all };
}

/**
 * The entry a selection names: the queued work that holds an item, or a turn. A turn on no loaded
 * page opens from `turn`, read on its own, when it belongs to this agent.
 */
export function selectedWorkEntry(
  { all, sessions }: Pick<ReturnType<typeof agentActivityEntries>, "all" | "sessions">,
  selection: { itemId?: string; turnId?: string },
  turn: AgentWorkTurnView | undefined,
  agentId: string,
  requests: readonly AgentRequestView[],
) {
  const { itemId } = selection;
  if (itemId)
    return all.find((entry) =>
      entry.kind === "queue"
        ? entry.queue.items.some((item) => item.id === itemId)
        : entry.turn.itemIds.includes(itemId),
    );
  return (
    all.find((entry) => entry.id === selection.turnId) ??
    (turn?.userAgentId === agentId
      ? turnEntry(turn, undefined, sessions.get(turn.sessionId), requests)
      : undefined)
  );
}

/**
 * What a work row says beside its subject: where the work came from, and a summary, which an open
 * request replaces with its own question or title. Also returns that open request.
 */
export function workEntryDetails(
  entry: WorkEntry,
  sessions: ReadonlyMap<string, AgentWorkSessionView>,
  conversations: readonly (Parameters<typeof conversationName>[0] & { id: string })[] | undefined,
  requests: readonly AgentRequestView[],
) {
  const session = sessions.get(
    entry.kind === "turn" ? entry.turn.sessionId : entry.queue.sessionId,
  );
  const place = session?.origin ?? session?.destination;
  const conversation = conversations?.find((item) => item.id === place?.conversationId);
  let context = session ? sessionKindLabels[session.kind] : "";
  if (conversation) context = conversationName(conversation);
  if (session?.placeVisible === false) context = hiddenConversation;
  const request =
    entry.kind === "turn"
      ? requests.find((item) => item.turnId === entry.id && isOpenRequest(item))
      : undefined;
  let summary =
    entry.kind === "turn"
      ? (entry.turn.activity ?? undefined)
      : queueReasons[entry.queue.waitReason];
  const prompt = request?.payload;
  if (prompt?.type === "questions")
    summary = prompt.questions.map((item) => item.question).join(" · ");
  else if (prompt?.type === "proposal") summary = prompt.summary;
  else if (prompt) summary = prompt.title;
  return {
    request,
    summary,
    context:
      entry.kind === "queue"
        ? `${context}${entry.queue.items.length > 1 ? ` · ${entry.queue.items.length} inputs` : ""}`
        : context,
  };
}
