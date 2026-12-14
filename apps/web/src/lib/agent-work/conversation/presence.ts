import type { AgentPresenceView } from "@substrate/contracts/agent-work";

import { indicatorPlacement, indicatorThread } from "./indicator-placement";

/**
 * The pane that shows the work: its thread, or the top level when the work answers the thread's
 * root, which the top level lists. The owner's turns use the same rule.
 */
function presenceThread(entry: AgentPresenceView) {
  return indicatorThread(entry.threadId, entry.anchorMessageId ?? undefined);
}

/**
 * Where other people's agents show in a pane of `threadId` that lists `messageIds`: under their
 * anchor message when the pane lists it, otherwise in the pane's composer notice. Without
 * `messageIds` every anchor counts as listed; without `threadId` every thread is in the pane.
 */
export function presencePlacements(
  presence: readonly AgentPresenceView[],
  messageIds?: ReadonlySet<string>,
  threadId?: string | null,
) {
  const anchored = new Map<string, AgentPresenceView[]>();
  const unanchored: AgentPresenceView[] = [];
  for (const entry of presence) {
    if (threadId !== undefined && presenceThread(entry) !== threadId) continue;
    const anchor = entry.anchorMessageId;
    if (indicatorPlacement(anchor, messageIds) === "notice" || anchor === null) {
      unanchored.push(entry);
      continue;
    }
    const list = anchored.get(anchor);
    if (list) list.push(entry);
    else anchored.set(anchor, [entry]);
  }
  return { anchored, unanchored };
}

/** What a reader sees of another person's agent: it works, or it waits; never what on. */
export function presenceStatus(
  entry: Pick<AgentPresenceView, "status" | "availableAt">,
  now = Date.now(),
) {
  if (entry.status === "queued")
    return {
      tone: "muted",
      mood: "waiting",
      label:
        entry.availableAt && Date.parse(entry.availableAt) > now ? "Gathering updates" : "Queued",
    } as const;
  // The same tone and mood as the owner's running or waiting turn.
  return entry.status === "running"
    ? ({ tone: "working", mood: "working", label: "Working…" } as const)
    : ({ tone: "working", mood: "listening", label: "Waiting" } as const);
}
