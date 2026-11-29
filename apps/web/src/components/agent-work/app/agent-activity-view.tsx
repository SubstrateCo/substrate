import type { ReactNode } from "react";

import { WorkStatusTag } from "../work-status-tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/error-state";
import { ListBody } from "@/components/feedback/list-body";
import { LoadingState } from "@/components/feedback/loading-state";
import { StaleNotice } from "@/components/feedback/stale-notice";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { rowStateVariants } from "@/components/layout/row-state";
import { Pager, type PagerProps } from "@/components/table/table-pagination";
import { Timestamp } from "@/components/time/timestamp";
import { Heading } from "@/components/ui/heading";
import { Item, ItemContent, ItemHeader, ItemMedia } from "@/components/ui/item";
import type { WorkStatus } from "@/lib/agent-work/status";
import type { WorkGroup } from "@/lib/agent-work/work-console";
import { listPhase } from "@/lib/resource-state";
import { cn } from "cn";
import { Check, Clock, Hand, History, ListTodo } from "lucide-react";

export type ConsoleRow = {
  id: string;
  subject: string;
  group: WorkGroup;
  status: WorkStatus;
  context: string;
  createdAt: string;
  selected: boolean;
};

function WorkRow({ row, onSelect }: { row: ConsoleRow; onSelect: (id: string) => void }) {
  const icons = { "Needs you": Hand, Waiting: Clock, History: Check, Running: ListTodo };
  const Icon = icons[row.group];
  return (
    <Item asChild>
      <button
        type="button"
        aria-current={row.selected ? "true" : undefined}
        onClick={() => onSelect(row.id)}
        className={cn("text-left", rowStateVariants({ selected: row.selected }))}
      >
        <ItemMedia>
          <Icon aria-hidden="true" className="size-4 text-muted-foreground" />
        </ItemMedia>
        <ItemContent className="min-w-0">
          <ItemHeader>
            <span className="min-w-0 flex-1 truncate font-medium">{row.subject}</span>
            <Timestamp value={row.createdAt} className="shrink-0 text-xs text-muted-foreground" />
          </ItemHeader>
          <span className="flex min-w-0 items-center gap-2">
            <WorkStatusTag status={row.status} />
            <span className="min-w-0 truncate text-xs text-muted-foreground">{row.context}</span>
          </span>
        </ItemContent>
      </button>
    </Item>
  );
}

export function AgentActivityView({
  name,
  summary,
  mode,
  onModeChange,
  rows,
  loading,
  error,
  onRetry,
  onSelect,
  detail,
  pagination,
}: {
  name: string;
  summary: ReactNode;
  mode: "current" | "history";
  onModeChange: (mode: "current" | "history") => void;
  rows: ConsoleRow[];
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
  onSelect: (id: string) => void;
  detail?: ReactNode;
  pagination?: PagerProps;
}) {
  const groups: WorkGroup[] =
    mode === "current" ? ["Needs you", "Running", "Waiting"] : ["History"];
  return (
    <section
      aria-label="Agent work"
      className="@container/work flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
        <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          {summary}
        </div>
        <SegmentedControl
          aria-label="Work view"
          value={mode}
          options={[
            { value: "current", label: "Current", icon: ListTodo },
            { value: "history", label: "History", icon: History },
          ]}
          onValueChange={onModeChange}
        />
      </div>
      <div className="flex min-h-0 min-w-0 flex-1">
        <div
          className={cn(
            "min-h-0 min-w-0 flex-1 flex-col",
            detail
              ? "hidden @min-[52rem]/work:flex @min-[52rem]/work:max-w-sm @min-[52rem]/work:border-r"
              : "flex",
          )}
        >
          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
            <ListBody
              phase={listPhase({ items: rows, loading, error })}
              loading={<LoadingState label="Loading work" variant="compact" />}
              error={<ErrorState title="Couldn’t load work" onRetry={onRetry} />}
              stale={<StaleNotice title="Couldn’t refresh work" onRetry={onRetry} />}
              empty={
                <ContentNotice
                  icon={mode === "current" ? Check : History}
                  title={
                    mode === "current" ? "Nothing waiting on this agent" : "No completed work yet"
                  }
                  description={
                    mode === "current"
                      ? `${name} has no active or queued work. New work will appear here.`
                      : "Finished work and its results will appear here."
                  }
                />
              }
            >
              {() => (
                <div className="grid content-start gap-6">
                  {groups.map((group) => {
                    const entries = rows.filter((row) => row.group === group);
                    if (!entries.length) return null;
                    return (
                      <section key={group} aria-label={group} className="grid min-w-0 gap-2">
                        <Heading level={2} variant="label" className="flex items-center gap-2 px-3">
                          {group}
                          <span className="font-normal tabular-nums">{entries.length}</span>
                        </Heading>
                        <ul
                          aria-label={group === "History" ? "Work history" : `${group} work`}
                          className="grid gap-1"
                        >
                          {entries.map((row) => (
                            <li key={row.id} className="grid min-w-0">
                              <WorkRow row={row} onSelect={onSelect} />
                            </li>
                          ))}
                        </ul>
                      </section>
                    );
                  })}
                </div>
              )}
            </ListBody>
          </div>
          {pagination && (
            <div className="border-t px-4 py-2">
              <Pager {...pagination} />
            </div>
          )}
        </div>
        {detail && <div className="flex min-h-0 min-w-0 flex-1 flex-col">{detail}</div>}
      </div>
    </section>
  );
}
