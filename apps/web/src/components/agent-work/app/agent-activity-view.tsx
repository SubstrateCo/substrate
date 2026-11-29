import type { ReactNode } from "react";

import { WorkConsoleLayout } from "./work-console-layout";
import { WorkList, type WorkListRow } from "./work-list";
import { ContentNotice } from "@/components/feedback/content-notice";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { Pager, type PagerProps } from "@/components/table/table-pagination";
import type { WorkGroup } from "@/lib/agent-work/work-console";
import { Check, Clock, Hand, History, ListTodo } from "lucide-react";

export type ConsoleRow = WorkListRow & { group: WorkGroup };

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
  const icons = { "Needs you": Hand, Running: ListTodo, Waiting: Clock, History: Check };
  return (
    <WorkConsoleLayout
      label="Agent work"
      header={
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
      }
      list={
        <WorkList
          groups={groups.map((group) => ({
            label: group,
            listLabel: group === "History" ? "Work history" : `${group} work`,
            icon: icons[group],
            rows: rows.filter((row) => row.group === group),
          }))}
          loading={loading}
          error={error}
          onRetry={onRetry}
          onSelect={onSelect}
          empty={
            <ContentNotice
              icon={mode === "current" ? Check : History}
              title={mode === "current" ? "Nothing waiting on this agent" : "No completed work yet"}
              description={
                mode === "current"
                  ? `${name} has no active or queued work. New work will appear here.`
                  : "Finished work and its results will appear here."
              }
            />
          }
        />
      }
      footer={pagination && <Pager {...pagination} />}
      detail={detail}
    />
  );
}
