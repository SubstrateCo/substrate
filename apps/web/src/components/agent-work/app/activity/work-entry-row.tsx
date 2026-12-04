import { liveTurnStatuses, type AgentRequestView } from "@substrate/contracts/agent-work";

import type { ReactNode } from "react";

import type { WorkListRow } from "../work-list";
import { RemoveQueuedWork } from "./remove-queued-work";
import { StopWorkButton } from "./stop-work-button";
import { outputLabel, outputLink } from "@/lib/agent-work/links";
import { turnLabel, turnTone } from "@/lib/agent-work/status";
import { entryTime, queueStatus, type WorkEntry } from "@/lib/agent-work/work-console";

export function workEntryRow(
  entry: WorkEntry,
  organizationId: string,
  now: number,
  request?: AgentRequestView,
): Pick<WorkListRow, "id" | "subject" | "createdAt" | "result" | "actions" | "status"> {
  const output =
    entry.kind === "turn"
      ? entry.turn.outputs.find((output) => outputLink(organizationId, output))
      : undefined;
  const link = output && outputLink(organizationId, output);
  let actions: ReactNode;
  if (entry.kind === "queue") actions = <RemoveQueuedWork items={entry.queue.items} />;
  else if (liveTurnStatuses.includes(entry.turn.status))
    actions = <StopWorkButton turn={entry.turn} />;
  return {
    id: entry.id,
    subject: entry.subject,
    createdAt: entryTime(entry),
    result: output && link ? { label: outputLabel(output), link } : undefined,
    actions,
    status:
      entry.kind === "turn"
        ? {
            tone: turnTone(entry.turn, request),
            label:
              entry.group === "History" &&
              entry.turn.status === "completed" &&
              entry.turn.outcome !== "silent"
                ? "Completed"
                : turnLabel(entry.turn, now, request),
          }
        : queueStatus(entry.queue),
  };
}
