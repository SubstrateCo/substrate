import { liveTurnStatuses, type AgentRequestView } from "@substrate/contracts/agent-work";
import { outputLabel, outputLink } from "@substrate/contracts/agent-work/presentation/links";
import {
  entryTime,
  workEntryStatus,
  type WorkEntry,
} from "@substrate/contracts/agent-work/presentation/work-console";

import type { ReactNode } from "react";

import type { WorkListRow } from "../work-list";
import { RemoveQueuedWork, StopWorkButton } from "./work-actions";
import { workLinks, type WorkLink } from "@/features/agent-work/links";

/** A work entry as a list row: its status, its first result, and Stop or Remove from queue. */
export function workEntryRow(
  entry: WorkEntry,
  now: number,
  request: AgentRequestView | undefined,
  onOpen: (link: WorkLink) => void,
): Pick<WorkListRow, "id" | "subject" | "createdAt" | "result" | "actions" | "status"> {
  const output =
    entry.kind === "turn"
      ? entry.turn.outputs.find((item) => outputLink(workLinks, item))
      : undefined;
  const link = output && outputLink(workLinks, output);
  let actions: ReactNode;
  if (entry.kind === "queue") actions = <RemoveQueuedWork items={entry.queue.items} />;
  else if (liveTurnStatuses.includes(entry.turn.status))
    actions = <StopWorkButton turn={entry.turn} />;
  return {
    id: entry.id,
    subject: entry.subject,
    createdAt: entryTime(entry),
    result:
      output && link ? { label: outputLabel(output), onPress: () => onOpen(link) } : undefined,
    actions,
    status: workEntryStatus(entry, now, request),
  };
}
