import type { ReactNode } from "react";

import type { AgentListItem } from "./agents-workspace-view";
import { AttentionAgentAvatar } from "./attention-agent-avatar";
import { WorkList, type WorkListGroup } from "./work-list";
import { ContentNotice } from "@/components/feedback/content-notice";
import { FilterBar, type FilterValue } from "@/components/filters";
import { PageHeader } from "@/components/layout/page-header";
import { PageBody, PageToolbar } from "@/components/layout/page-layout";
import { MobileBackButton } from "@/components/layout/page-layout/mobile-back-button";
import { Pager, type PagerProps } from "@/components/table/pagination/table-pagination";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { routineDateRanges, type RoutineDateRange } from "@/lib/agent-work/routines/date-range";
import { Bot, CalendarDays, ChevronDown, Repeat } from "lucide-react";

export function RoutinesOverviewView({
  agents,
  agentId,
  onAgentChange,
  search,
  onSearchChange,
  dateRange,
  onDateRangeChange,
  groups,
  stats,
  routineCount,
  loading,
  error,
  onRetry,
  onSelect,
  onManage,
  onClearFilters,
  pagination,
  filtered,
}: {
  agents: AgentListItem[];
  agentId: string;
  onAgentChange: (id: string) => void;
  search: string;
  onSearchChange: (value: string) => void;
  dateRange: RoutineDateRange;
  onDateRangeChange: (value: RoutineDateRange) => void;
  groups: WorkListGroup[];
  stats: { label: string; value: number }[];
  routineCount: number;
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
  onSelect: (id: string) => void;
  onManage: (agentId: string) => void;
  onClearFilters: () => void;
  pagination?: PagerProps;
  filtered: boolean;
}) {
  const filters: FilterValue<"agent" | "date"> = {};
  if (agentId !== "all") filters.agent = { operator: "is", values: [agentId] };
  if (dateRange !== "all") filters.date = { operator: "is", values: [dateRange] };
  let manage: ReactNode;
  if (agents.length === 1)
    manage = (
      <Button variant="outline" size="sm" onClick={() => onManage(agents[0]!.id)}>
        Manage routines
      </Button>
    );
  else if (agents.length > 1)
    manage = (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm">
            Manage routines <ChevronDown aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {agents.map((agent) => (
            <DropdownMenuItem key={agent.id} onSelect={() => onManage(agent.id)}>
              <span aria-hidden>
                <AttentionAgentAvatar name={agent.name} avatar={agent.avatar} />
              </span>
              {agent.name}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  let emptyTitle = "No routines yet";
  let emptyDescription =
    "Give an agent a schedule for recurring work. Its progress and results will appear here.";
  let emptyAction: ReactNode;
  if (routineCount > 0) {
    emptyTitle = "No routine runs yet";
    emptyDescription =
      "Your schedules are set up. Runs and results will appear here when scheduled work starts.";
  }
  if (agents.length === 1)
    emptyAction = (
      <Button size="sm" onClick={() => onManage(agents[0]!.id)}>
        Manage routines
      </Button>
    );
  if (filtered) {
    emptyTitle = "No matching routine runs";
    emptyDescription =
      "Try another date range or agent, or clear your search. Search covers the current page.";
    emptyAction = (
      <Button variant="outline" size="sm" onClick={onClearFilters}>
        Clear filters
      </Button>
    );
  }
  return (
    <section aria-label="Routines overview" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <PageBody
        width="reading"
        scroll="body"
        header={
          <div className="space-y-4">
            <PageHeader
              title="Routines"
              leading={<MobileBackButton label="Back to agents" />}
              description="Scheduled work and results across your agents."
              actions={manage}
            />
            <dl aria-label="Routine summary" className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
              {stats.map((stat) => (
                <div key={stat.label} className="flex items-center gap-2">
                  <dt className="text-muted-foreground">{stat.label}</dt>
                  <dd className="font-medium tabular-nums">
                    {loading || error ? "—" : stat.value}
                  </dd>
                </div>
              ))}
            </dl>
            <PageToolbar>
              <Input
                type="search"
                aria-label="Search routine history"
                placeholder="Search this page…"
                value={search}
                onChange={(event) => onSearchChange(event.target.value)}
                className="w-72 max-w-full min-w-0 max-sm:w-full"
              />
              <FilterBar
                aria-label="Routine filters"
                value={filters}
                onValueChange={(value) => {
                  onAgentChange(value.agent?.values[0] ?? "all");
                  onDateRangeChange(
                    routineDateRanges.find((range) => range.value === value.date?.values[0])
                      ?.value ?? "all",
                  );
                }}
                onClear={onClearFilters}
                fields={[
                  {
                    id: "agent",
                    label: "Agent",
                    icon: Bot,
                    kind: "option",
                    operators: ["is"],
                    options: agents.map((agent) => ({
                      value: agent.id,
                      label: agent.name,
                      icon: (
                        <span aria-hidden>
                          <AttentionAgentAvatar name={agent.name} avatar={agent.avatar} />
                        </span>
                      ),
                    })),
                  },
                  {
                    id: "date",
                    label: "Date",
                    icon: CalendarDays,
                    kind: "option",
                    operators: ["is"],
                    options: routineDateRanges.filter((range) => range.value !== "all"),
                  },
                ]}
              />
              {search.trim() && agentId === "all" && dateRange === "all" && (
                <Button variant="ghost" size="sm" onClick={onClearFilters}>
                  Clear filters
                </Button>
              )}
            </PageToolbar>
            <p className="text-xs text-muted-foreground">
              {dateRange === "all" && "All time. "}Date filters apply to past runs. Current work
              stays visible.
            </p>
          </div>
        }
        footer={pagination && <Pager {...pagination} />}
      >
        <WorkList
          collapsible
          groups={groups}
          loading={loading}
          error={error}
          onRetry={onRetry}
          onSelect={onSelect}
          empty={
            <ContentNotice
              icon={Repeat}
              title={emptyTitle}
              description={emptyDescription}
              action={emptyAction}
            />
          }
        />
      </PageBody>
    </section>
  );
}
