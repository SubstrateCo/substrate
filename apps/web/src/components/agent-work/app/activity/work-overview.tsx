import { useState, type ReactNode } from "react";

import { WorkList, type WorkListGroup, type WorkListRow } from "../work-list";
import { ContentNotice } from "@/components/feedback/content-notice";
import { FilterBar } from "@/components/filters";
import { PageHeader } from "@/components/layout/page-header";
import { PageBody, PageToolbar } from "@/components/layout/page-layout";
import { Pager, type PagerProps } from "@/components/table/pagination/table-pagination";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { Input } from "@/components/ui/input";
import { Check, History, Laptop, ListTodo, MessageSquare } from "lucide-react";

const outcomes = [
  { value: "done", label: "Completed" },
  { value: "failed", label: "Failed" },
  { value: "muted", label: "Nothing to report" },
  { value: "idle", label: "Stopped" },
];

export function WorkOverview({
  name,
  current,
  history,
  desktopLabel,
  loading,
  error,
  pagination,
  onRetry,
  onSelect,
  onMessage,
  notes,
}: {
  name: string;
  current: WorkListGroup[];
  history: WorkListRow[];
  desktopLabel?: string;
  loading: boolean;
  error: Error | null;
  pagination?: PagerProps;
  onRetry: () => void;
  onSelect: (id: string) => void;
  onMessage: () => void;
  notes?: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [outcome, setOutcome] = useState<string>();
  const needle = query.trim().toLowerCase();
  const filtered = !!needle || !!outcome;
  const visible = history.filter(
    (row) =>
      (!outcome || row.status.tone === outcome) &&
      (!needle ||
        `${row.subject} ${row.context} ${row.summary ?? ""}`.toLowerCase().includes(needle)),
  );
  const count = current.reduce((total, group) => total + group.rows.length, 0);
  const clear = () => {
    setQuery("");
    setOutcome(undefined);
  };
  return (
    <div className="@container/agent-work flex min-h-0 min-w-0 flex-1 flex-col">
      <PageBody
        width="full"
        scroll="content"
        header={
          <PageHeader
            title="Work"
            description={
              <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                {current.map((group) => (
                  <span key={group.label}>
                    <span className="font-medium text-foreground tabular-nums">
                      {loading || error ? "—" : group.rows.length}
                    </span>{" "}
                    {group.label.toLowerCase()}
                  </span>
                ))}
                {desktopLabel && (
                  <span className="flex items-center gap-1">
                    <Laptop aria-hidden className="size-3.5 shrink-0" />
                    {desktopLabel}
                  </span>
                )}
              </span>
            }
            actions={
              <Button variant="outline" size="sm" onClick={onMessage}>
                <MessageSquare aria-hidden />
                Message {name}
              </Button>
            }
          />
        }
      >
        <div className="grid min-h-0 min-w-0 flex-1 auto-rows-max grid-cols-1 content-start gap-6 overflow-y-auto overscroll-contain @4xl/agent-work:auto-rows-auto @4xl/agent-work:grid-cols-5 @4xl/agent-work:grid-rows-1 @4xl/agent-work:overflow-hidden">
          <section
            aria-label="Recent activity"
            className="flex min-h-0 min-w-0 flex-col gap-4 @4xl/agent-work:col-span-3"
          >
            <div className="shrink-0 space-y-4 border-b pb-4">
              <div className="flex items-center justify-between gap-2">
                <Heading level={2} variant="section">
                  Recent activity
                </Heading>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {loading || error ? "—" : visible.length} on this page
                </span>
              </div>
              <PageToolbar>
                <div className="flex w-60 max-w-full min-w-0 max-sm:w-full">
                  <Input
                    type="search"
                    aria-label="Search work history"
                    placeholder="Search activity on this page…"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </div>
                <FilterBar
                  aria-label="Work history filters"
                  value={outcome ? { outcome: { operator: "is", values: [outcome] } } : {}}
                  fields={[
                    {
                      id: "outcome",
                      label: "Outcome",
                      icon: Check,
                      kind: "option",
                      operators: ["is"],
                      options: outcomes,
                    },
                  ]}
                  onValueChange={(value) => setOutcome(value.outcome?.values[0])}
                  onClear={clear}
                />
                {needle && !outcome && (
                  <Button variant="ghost" size="sm" onClick={clear}>
                    Clear search
                  </Button>
                )}
              </PageToolbar>
            </div>
            <section
              aria-label="Work history results"
              tabIndex={0}
              className="min-w-0 @4xl/agent-work:min-h-0 @4xl/agent-work:flex-1 @4xl/agent-work:overflow-y-auto @4xl/agent-work:overscroll-contain"
            >
              <WorkList
                groups={[
                  { label: "Past work", listLabel: "Work history", icon: History, rows: visible },
                ]}
                loading={loading}
                error={error}
                onRetry={onRetry}
                onSelect={onSelect}
                empty={
                  <ContentNotice
                    icon={History}
                    title={filtered ? "No matching activity" : "No past work yet"}
                    description={
                      filtered
                        ? "Try another search or outcome. Search covers this page."
                        : `Completed work and results from ${name} will appear here.`
                    }
                    action={
                      filtered ? (
                        <Button variant="outline" size="sm" onClick={clear}>
                          Clear filters
                        </Button>
                      ) : undefined
                    }
                  />
                }
              />
            </section>
            {pagination && (
              <div className="shrink-0 border-t pt-4">
                <Pager {...pagination} />
              </div>
            )}
          </section>
          <aside
            aria-label="Current work"
            className="order-first flex min-h-0 min-w-0 flex-col gap-4 border-b pb-4 @4xl/agent-work:order-none @4xl/agent-work:col-span-2 @4xl/agent-work:border-b-0 @4xl/agent-work:border-l @4xl/agent-work:pb-0 @4xl/agent-work:pl-6"
          >
            <header className="flex shrink-0 items-center justify-between gap-2">
              <Heading level={2} variant="section">
                Current work
              </Heading>
              <span className="text-xs text-muted-foreground tabular-nums">
                {loading || error ? "—" : count} {count === 1 ? "item" : "items"}
              </span>
            </header>
            <section
              aria-label="Current work items"
              tabIndex={0}
              className="min-w-0 @4xl/agent-work:min-h-0 @4xl/agent-work:flex-1 @4xl/agent-work:overflow-y-auto @4xl/agent-work:overscroll-contain"
            >
              {!error && (
                <WorkList
                  groups={current}
                  loading={loading}
                  error={null}
                  onRetry={onRetry}
                  onSelect={onSelect}
                  empty={
                    <ContentNotice
                      variant="compact"
                      icon={ListTodo}
                      title={history.length ? "No active work" : "Ready for the first task"}
                      description={`Send ${name} a message to start something new. Past work stays in Recent activity.`}
                      action={
                        <Button variant="outline" size="sm" onClick={onMessage}>
                          Message {name}
                        </Button>
                      }
                    />
                  }
                />
              )}
              {notes && <div className="mt-6 border-t pt-6">{notes}</div>}
            </section>
          </aside>
        </div>
      </PageBody>
    </div>
  );
}
