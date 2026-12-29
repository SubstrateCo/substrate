import type { AgentWorkTurnView } from "@substrate/contracts/agent-work";

import { Link } from "@tanstack/react-router";

import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { turnLabel, turnTone } from "@/lib/agent-work/status";
import { formatDateTime } from "@/lib/format/date";
import { agentLink } from "@/lib/navigation/record-links";
import { Check, Clock, TriangleAlert } from "lucide-react";

export function RoutineRunLink({ run, now }: { run: AgentWorkTurnView; now: number }) {
  const { organizationId } = useWorkspaceScope();
  const tone = turnTone(run);
  const alert = tone === "failed" || tone === "attention";
  const statusIcon = run.status === "completed" ? Check : Clock;
  const Icon = alert ? TriangleAlert : statusIcon;
  const label = tone === "done" ? "Completed" : turnLabel(run, now);
  return (
    <Link
      {...agentLink(organizationId, run.userAgentId, { view: "work", turnId: run.id })}
      className={`inline-flex w-fit items-center gap-1 text-xs hover:underline ${alert ? "text-warning-text" : "text-muted-foreground"}`}
    >
      <Icon aria-hidden className="size-3.5 shrink-0" />
      {label} · {formatDateTime(run.finishedAt ?? run.startedAt ?? run.createdAt, now)}
    </Link>
  );
}
