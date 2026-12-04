import type { ReactNode } from "react";

import { WorkList, type WorkListRow } from "../work-list";
import { ContentNotice } from "@/components/feedback/content-notice";
import { PageHeader } from "@/components/layout/page-header";
import { PageBody } from "@/components/layout/page-layout";
import { PageSheet } from "@/components/layout/sheet/page-sheet";
import { Pager, type PagerProps } from "@/components/table/pagination/table-pagination";
import { Button } from "@/components/ui/button";
import type { WorkGroup } from "@/lib/agent-work/work-console";
import { Check, Clock, Hand, History, ListTodo, MessageSquare } from "lucide-react";

export type ConsoleRow = WorkListRow & { group: WorkGroup };

export function AgentActivityView({
  name,
  summary,
  rows,
  loading,
  error,
  onRetry,
  onSelect,
  onCloseDetail,
  onMessage,
  detail,
  pagination,
}: {
  name: string;
  summary: ReactNode;
  rows: ConsoleRow[];
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
  onSelect: (id: string) => void;
  onCloseDetail: () => void;
  onMessage: () => void;
  detail?: ReactNode;
  pagination?: PagerProps;
}) {
  const groups: { group: WorkGroup; label: string; icon: typeof Check }[] = [
    { group: "Needs you", label: "Needs you", icon: Hand },
    { group: "Running", label: "In progress", icon: ListTodo },
    { group: "Waiting", label: "Waiting", icon: Clock },
    { group: "History", label: "Recent activity", icon: History },
  ];
  const idle = rows.length > 0 && rows.every((row) => row.group === "History");
  return (
    <section aria-label="Agent work" className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <PageBody width="reading">
        <PageHeader
          title="Work"
          description={`What ${name} is working on and what’s ready for you.`}
          actions={
            <Button variant="outline" size="sm" onClick={onMessage}>
              <MessageSquare aria-hidden />
              Message {name}
            </Button>
          }
        />
        {(summary || idle) && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <div className="flex flex-wrap items-center gap-2">{summary}</div>
            {idle && (
              <span className="flex items-center gap-2">
                <Check aria-hidden className="size-3.5" />
                No active work
              </span>
            )}
          </div>
        )}
        <WorkList
          collapsible
          groups={groups.map(({ group, label, icon }) => ({
            label,
            listLabel: group === "History" ? "Work history" : `${group} work`,
            icon,
            rows: rows.filter((row) => row.group === group),
            footer: group === "History" && pagination ? <Pager {...pagination} /> : undefined,
          }))}
          loading={loading}
          error={error}
          onRetry={onRetry}
          onSelect={onSelect}
          empty={
            <ContentNotice
              icon={ListTodo}
              title="Ready for the first task"
              description={`Send ${name} a message to get started. Progress and results will appear here.`}
              action={
                <Button size="sm" onClick={onMessage}>
                  Message {name}
                </Button>
              }
            />
          }
        />
      </PageBody>
      <PageSheet
        open={!!detail}
        onOpenChange={(open) => !open && onCloseDetail()}
        label="Work details"
      >
        {detail}
      </PageSheet>
    </section>
  );
}
