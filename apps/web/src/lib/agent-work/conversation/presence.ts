import type { AgentPresenceView } from "@substrate/contracts/agent-work";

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
