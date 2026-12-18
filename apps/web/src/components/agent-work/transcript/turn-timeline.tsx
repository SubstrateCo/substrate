import type { HarnessPlan } from "@substrate/contracts/harness-runtime";

import { Link } from "@tanstack/react-router";

import { useState, type ReactNode } from "react";

import { ContentNotice } from "@/components/feedback/content-notice";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { MessageMarkdown } from "@/components/messaging/markdown/message-markdown";
import { Timestamp } from "@/components/time/timestamp";
import { Skeleton } from "@/components/ui/skeleton";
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
import { outputLabel } from "@/lib/agent-work/links";
import { formatDuration } from "@/lib/agent-work/time";
import {
  groupTranscriptEntries,
  type TranscriptEntry,
  type TranscriptGroup,
} from "@/lib/agent-work/transcript/transcript";
import type { RecordLink } from "@/lib/navigation/record-links";
import {
  Bot,
  Check,
  Circle,
  CornerDownRight,
  FileSearch,
  Hand,
  ListTodo,
  MessageSquarePlus,
  Pencil,
  RotateCcw,
  Search,
  Terminal,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";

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

const traceStatuses: Partial<Record<Step["state"], "running" | "error" | "pending">> = {
  current: "running",
  error: "error",
  pending: "pending",
};

const toolIcons = new Map<string, LucideIcon>([
  ["read", FileSearch],
  ["edit", Pencil],
  ["delete", Pencil],
  ["search", Search],
  ["execute", Terminal],
  ["shell", Terminal],
]);

const planStatusLabels = { in_progress: "In progress", pending: "Pending", completed: "Done" };

const summaryOrder: Step["state"][] = [
  "current",
  "pending",
  "paused",
  "cancelled",
  "error",
  "interrupted",
];

function ToolGroup({ group }: { group: Extract<TranscriptGroup, { type: "tools" }> }) {
  const [open, setOpen] = useState<boolean>();
  const byState = Object.groupBy(group.steps, (step) => step.state);
  let status: "running" | "error" | undefined;
  if (byState.error) status = "error";
  else if (byState.current) status = "running";
  const summary =
    summaryOrder
      .flatMap((state) => {
        const count = byState[state]?.length;
        return count ? [`${count} ${labels[state].toLowerCase()}`] : [];
      })
      .join(" · ") || "Completed";
  return (
    <li className="min-w-0">
      <Trace>
        <TraceCollapsible
          open={open ?? summaryOrder.some((state) => state !== "cancelled" && byState[state])}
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
              {group.steps.map((step) => {
                const Icon = toolIcons.get(step.toolKind ?? "") ?? Wrench;
                return (
                  <TraceCollapsible key={step.key}>
                    <TraceCollapsibleTrigger>
                      <TraceLine status={traceStatuses[step.state]}>
                        <TraceIcon>
                          <Icon />
                        </TraceIcon>
                        <TraceTitle>{`${labels[step.state]}: ${step.text}`}</TraceTitle>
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
              })}
            </Trace>
          </TraceCollapsibleContent>
        </TraceCollapsible>
      </Trace>
    </li>
  );
}

function PlanProgress({ plan }: { plan: HarnessPlan }) {
  const completed = plan.steps.filter((step) => step.status === "completed").length;
  return (
    <li className="min-w-0">
      <TraceCollapsible>
        <TraceCollapsibleTrigger>
          <TraceLine>
            <TraceIcon>
              <ListTodo />
            </TraceIcon>
            <TraceTitle>Plan</TraceTitle>
            {plan.steps.length > 0 && (
              <TraceDescription>
                {completed} of {plan.steps.length} complete
              </TraceDescription>
            )}
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent>
          {plan.summary && <p className="text-xs wrap-anywhere">{plan.summary}</p>}
          <ol className="space-y-2 text-xs">
            {plan.steps.map((step, index) => (
              <li key={index} className="flex items-start gap-2">
                {step.status === "completed" ? (
                  <Check aria-hidden="true" className="size-3.5 shrink-0" />
                ) : (
                  <Circle aria-hidden="true" className="size-3.5 shrink-0" />
                )}
                <span className="wrap-anywhere">{step.text}</span>
                <span className="shrink-0 text-muted-foreground">
                  {planStatusLabels[step.status]}
                </span>
              </li>
            ))}
          </ol>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </li>
  );
}

export function TurnTimelineLoading() {
  return (
    <ol aria-hidden="true" className="grid gap-3 px-5 py-4">
      {[0, 1].map((i) => (
        <li key={i} className="flex min-w-0 gap-2.5">
          <div className="mt-0.5 size-5 shrink-0">
            <Skeleton />
          </div>
          <div className="min-w-0 flex-1 text-sm">
            <SkeletonText width="90%" />
            <br />
            <SkeletonText width="60%" />
          </div>
        </li>
      ))}
    </ol>
  );
}

export function TurnTimeline({
  entries,
  renderRequest,
  outputLink,
}: {
  entries: TranscriptEntry[];
  renderRequest: (requestId: string) => ReactNode;
  outputLink: (entry: Extract<TranscriptEntry, { type: "output" }>) => RecordLink | undefined;
}) {
  if (!entries.length)
    return (
      <div className="flex flex-1 items-center justify-center px-5 py-4">
        <ContentNotice variant="inline" title="Nothing has happened yet" />
      </div>
    );
  return (
    <ol aria-label="Turn activity" className="grid gap-4 px-5 py-4">
      {groupTranscriptEntries(entries).map((entry) => {
        switch (entry.type) {
          case "text":
            return (
              <li key={entry.key} className="flex min-w-0 gap-2.5">
                <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-md bg-accent text-accent-foreground">
                  <Bot aria-hidden="true" className="size-3" />
                </span>
                <div className="min-w-0 flex-1 text-sm">
                  <div className="mb-1 text-xs font-medium text-muted-foreground">Agent</div>
                  <MessageMarkdown body={entry.text} linkPreviews={false} />
                </div>
              </li>
            );
          case "tools":
            return <ToolGroup key={entry.key} group={entry} />;
          case "plan":
            return <PlanProgress key={entry.key} plan={entry.plan} />;
          case "request":
            return (
              <li key={entry.key} className="min-w-0 text-xs text-muted-foreground">
                <span className="flex items-center gap-2">
                  <Hand aria-hidden="true" className="size-3.5 shrink-0" />
                  {entry.kind === "proposal" ? "Proposed an action" : "Asked you"}
                </span>
                {renderRequest(entry.requestId)}
              </li>
            );
          case "output": {
            const link = outputLink(entry);
            return (
              <li key={entry.key} className="flex items-center gap-2 text-xs text-muted-foreground">
                <CornerDownRight aria-hidden="true" className="size-3.5 shrink-0" />
                {link ? (
                  <Link {...link} className="font-medium text-primary hover:underline">
                    {outputLabel(entry.output)}
                  </Link>
                ) : (
                  outputLabel(entry.output)
                )}
              </li>
            );
          }
          case "input":
            return (
              <li key={entry.key} className="flex items-center gap-2 text-xs text-muted-foreground">
                <MessageSquarePlus aria-hidden="true" className="size-3.5 shrink-0" />
                Your new message was added to this work
              </li>
            );
          case "note":
            return (
              <li key={entry.key} className="text-xs wrap-anywhere text-muted-foreground">
                {entry.text}
              </li>
            );
          case "error":
            return (
              <li
                key={entry.key}
                className="flex min-w-0 gap-2 text-xs wrap-anywhere text-destructive"
              >
                <X aria-hidden="true" className="mt-px size-3.5 shrink-0" />
                {entry.text}
              </li>
            );
          case "attempt":
            return (
              <li
                key={entry.key}
                className="flex items-center gap-2 border-t pt-3 text-xs font-medium text-muted-foreground"
              >
                <RotateCcw aria-hidden="true" className="size-3.5 shrink-0" />
                Resumed after interruption · attempt {entry.attempt}
              </li>
            );
        }
      })}
    </ol>
  );
}
