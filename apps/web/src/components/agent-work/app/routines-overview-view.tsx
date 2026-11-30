import type { AgentListItem } from "./agents-workspace-view";
import { AttentionAgentAvatar } from "./attention-agent-avatar";
import { WorkList, type WorkListGroup } from "./work-list";
import { ContentNotice } from "@/components/feedback/content-notice";
import { FilterBar } from "@/components/filters";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Heading } from "@/components/ui/heading";
import { Input } from "@/components/ui/input";
import { Bot, Repeat } from "lucide-react";

export function RoutinesOverviewView({
  agents,
  agentId,
  onAgentChange,
  search,
  onSearchChange,
  groups,
  stats,
  loading,
  error,
  onRetry,
  onSelect,
  hasMore,
  fetchingMore,
  onLoadMore,
  filtered,
}: {
  agents: AgentListItem[];
  agentId: string;
  onAgentChange: (id: string) => void;
  search: string;
  onSearchChange: (value: string) => void;
  groups: WorkListGroup[];
  stats: { label: string; value: number; description: string }[];
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
  onSelect: (id: string) => void;
  hasMore: boolean;
  fetchingMore: boolean;
  onLoadMore: () => void;
  filtered: boolean;
}) {
  return (
    <section aria-label="Routines overview" className="min-h-0 flex-1 overflow-y-auto">
      <div className="space-y-6 p-6">
        <PageHeader
          title="Routines"
          description="Scheduled work across your agents. Follow live runs and explore their history."
        />
        <div aria-label="Routine statistics" className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          {stats.map((stat) => (
            <Card key={stat.label} size="sm">
              <CardHeader>
                <CardTitle>{stat.label}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <Heading level={2} variant="page">
                  {loading || error ? "—" : stat.value}
                </Heading>
                <CardDescription>{stat.description}</CardDescription>
              </CardContent>
            </Card>
          ))}
        </div>
        <div className="space-y-4">
          <div className="space-y-2">
            <Heading level={2} variant="label">
              Run activity
            </Heading>
            <p className="text-sm text-muted-foreground">
              Live work first, then past runs from newest to oldest.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="search"
              aria-label="Search routine history"
              placeholder="Search routines or agents…"
              value={search}
              onChange={(event) => onSearchChange(event.target.value)}
              className="w-72 max-w-full"
            />
            <FilterBar
              aria-label="Routine filters"
              value={agentId === "all" ? {} : { agent: { operator: "is", values: [agentId] } }}
              onValueChange={(value) => onAgentChange(value.agent?.values[0] ?? "all")}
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
                    icon: <AttentionAgentAvatar name={agent.name} avatar={agent.avatar} />,
                  })),
                },
              ]}
            />
          </div>
          <WorkList
            groups={groups}
            loading={loading}
            error={error}
            onRetry={onRetry}
            onSelect={onSelect}
            empty={
              <ContentNotice
                icon={Repeat}
                title={filtered ? "No matching routine runs" : "No routine runs yet"}
                description={
                  hasMore
                    ? "Load older history to see more runs."
                    : "Routine runs appear here when scheduled work starts. Manage schedules in each agent’s settings."
                }
              />
            }
          />
          {hasMore && (
            <div className="flex flex-col items-center gap-2">
              <Button variant="outline" size="sm" disabled={fetchingMore} onClick={onLoadMore}>
                {fetchingMore ? "Loading history…" : "Load older history"}
              </Button>
              <p className="text-xs text-muted-foreground">
                Stats include the history loaded so far.
              </p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
