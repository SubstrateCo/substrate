import { useState, type ReactNode } from "react";

import { Timestamp } from "@/components/time/timestamp";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";
import { formatDuration } from "@/lib/agent-work/time";
import type { TranscriptEntry, TranscriptGroup } from "@/lib/agent-work/transcript/transcript";
import { FileSearch, Pencil, Search, Terminal, Wrench } from "lucide-react";

type Step = Extract<TranscriptEntry, { type: "step" }>;

const labels: Record<Step["state"], string> = {
  current: "Running",
  done: "Completed",
  error: "Failed",
  interrupted: "Interrupted",
  pending: "Waiting",
  paused: "Paused",
  cancelled: "Cancelled",
};

const traceStatuses: Record<Step["state"], "running" | "error" | "pending" | undefined> = {
  current: "running",
  done: undefined,
  error: "error",
  interrupted: undefined,
  pending: "pending",
  paused: undefined,
  cancelled: undefined,
};

const toolIcons = new Map<string, ReactNode>([
  ["read", <FileSearch key="read" />],
  ["edit", <Pencil key="edit" />],
  ["delete", <Pencil key="delete" />],
  ["search", <Search key="search" />],
  ["execute", <Terminal key="execute" />],
  ["shell", <Terminal key="shell" />],
]);

function ToolStep({ step }: { step: Step }) {
  const title = `${labels[step.state]}: ${step.text}`;
  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger>
        <TraceLine status={traceStatuses[step.state]}>
          <TraceIcon>{toolIcons.get(step.toolKind ?? "") ?? <Wrench />}</TraceIcon>
          <TraceTitle>{title}</TraceTitle>
          {step.durationMs !== undefined && (
            <TraceDescription>
              {step.durationMs < 1000 ? "<1s" : formatDuration(step.durationMs)}
            </TraceDescription>
          )}
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent>
        <div className="space-y-1 text-xs">
          {step.summary && <p className="wrap-anywhere">{step.summary}</p>}
          {step.startedAt && (
            <p>
              Started <Timestamp value={step.startedAt} format="datetime" />
            </p>
          )}
        </div>
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

export function ToolGroup({ group }: { group: Extract<TranscriptGroup, { type: "tools" }> }) {
  const [open, setOpen] = useState<boolean>();
  const running = group.steps.filter((step) => step.state === "current").length;
  const failed = group.steps.filter((step) => step.state === "error").length;
  const interrupted = group.steps.filter((step) => step.state === "interrupted").length;
  const waiting = group.steps.filter((step) => step.state === "pending").length;
  const paused = group.steps.filter((step) => step.state === "paused").length;
  const cancelled = group.steps.filter((step) => step.state === "cancelled").length;
  let status: "running" | "error" | undefined;
  if (failed) status = "error";
  else if (running) status = "running";
  const summary =
    [
      running ? `${running} running` : undefined,
      waiting ? `${waiting} waiting` : undefined,
      paused ? `${paused} paused` : undefined,
      cancelled ? `${cancelled} cancelled` : undefined,
      failed ? `${failed} failed` : undefined,
      interrupted ? `${interrupted} interrupted` : undefined,
    ]
      .filter(Boolean)
      .join(" · ") || "Completed";
  return (
    <li className="min-w-0">
      <Trace>
        <TraceCollapsible
          open={open ?? !!(running || waiting || paused || failed || interrupted)}
          onOpenChange={setOpen}
        >
          <TraceCollapsibleTrigger>
            <TraceLine status={status}>
              <TraceIcon>
                <Wrench />
              </TraceIcon>
              <TraceTitle>
                {group.steps.length} {group.steps.length === 1 ? "action" : "actions"} · {summary}
              </TraceTitle>
            </TraceLine>
          </TraceCollapsibleTrigger>
          <TraceCollapsibleContent>
            <Trace>
              {group.steps.map((step) => (
                <ToolStep key={step.key} step={step} />
              ))}
            </Trace>
          </TraceCollapsibleContent>
        </TraceCollapsible>
      </Trace>
    </li>
  );
}
