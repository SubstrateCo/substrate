import { taskStatusLabels } from "@substrate/contracts/tasks";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useState } from "react";

import { InboxGroups } from "./inbox-groups";
import { dueGroups } from "./inbox-model";
import { getOwnedDeals } from "@/api/crm/requests";
import { getAssignedTasks } from "@/api/tasks/requests";
import { dealAmount } from "@/components/crm-records/record-kinds";
import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { IntentLink } from "@/components/layout/navigation/intent-link";
import { entityKinds } from "@/components/records/entity-kinds";
import { TaskStatusIcon } from "@/components/tasks/task-cues/task-status-icon";
import { DueDate } from "@/components/time/due-date";
import { Button } from "@/components/ui/button";
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { crmLink, recordLink } from "@/lib/navigation/record-links";
import { queryKeys } from "@/queries/keys";
import { cn } from "cn";
import { ArrowRight, CheckCheck } from "lucide-react";

type AssignedTask = Awaited<ReturnType<typeof getAssignedTasks>>["items"][number];
type OwnedDeal = Awaited<ReturnType<typeof getOwnedDeals>>["items"][number];
type Work = { kind: "task"; record: AssignedTask } | { kind: "deal"; record: OwnedDeal };
type Filter = "all" | Work["kind"];

const DealIcon = entityKinds.deal.icon;
const due = (work: Work) =>
  work.kind === "task" ? work.record.dueDate : work.record.expectedCloseDate;

/** The viewer's open tasks and deals, for the inbox's Assigned view. */
export function AssignedWork({ today }: { today: string }) {
  const { organizationId } = useWorkspaceScope();
  const apps = useOrganizationApps();
  const tasksEnabled = apps.enabled("tasks");
  const crmEnabled = apps.enabled("crm");
  const taskQuery = useQuery({
    queryKey: [...queryKeys.responsible(organizationId), "tasks"],
    queryFn: ({ signal }) => getAssignedTasks({ data: { organizationId }, signal }),
    retry: false,
    enabled: tasksEnabled,
    meta: { refreshError: "Couldn’t refresh your tasks" },
  });
  const dealQuery = useQuery({
    queryKey: [...queryKeys.responsible(organizationId), "deals"],
    queryFn: ({ signal }) => getOwnedDeals({ data: { organizationId }, signal }),
    retry: false,
    enabled: crmEnabled,
    meta: { refreshError: "Couldn’t refresh your deals" },
  });
  const [filter, setFilter] = useState<Filter>("all");
  /** Undefined when the app is off. */
  const tasks = tasksEnabled ? (taskQuery.data ?? { items: [], hasMore: false }) : undefined;
  const deals = crmEnabled ? (dealQuery.data ?? { items: [], hasMore: false }) : undefined;
  const loading = (tasksEnabled && taskQuery.isPending) || (crmEnabled && dealQuery.isPending);
  const error =
    (tasksEnabled && taskQuery.isError && !taskQuery.data) ||
    (crmEnabled && dealQuery.isError && !dealQuery.data);
  const onRetry = () => {
    if (tasksEnabled) void taskQuery.refetch();
    if (crmEnabled) void dealQuery.refetch();
  };
  if (loading) return <LoadingState label="Loading your assigned work" variant="compact" />;
  const work: Work[] = [
    ...(tasks?.items ?? []).map((record) => ({ kind: "task" as const, record })),
    ...(deals?.items ?? []).map((record) => ({ kind: "deal" as const, record })),
  ];
  if (!work.length && error)
    return <ErrorState title="Couldn't load your work" onRetry={onRetry} />;
  const sorted = work.toSorted((a, b) => (due(a) ?? "9999").localeCompare(due(b) ?? "9999"));
  const shown = filter === "all" ? sorted : sorted.filter((item) => item.kind === filter);
  const groups = dueGroups(shown, due, today);
  return (
    <div
      className={cn(
        "w-full min-w-0 gap-4",
        groups.length ? "grid content-start" : "flex flex-1 flex-col",
      )}
    >
      {error && <StaleNotice title="Some assigned work may be missing." onRetry={onRetry} />}
      {tasks && deals && work.length > 0 && (
        <div className="border-b">
          <Tabs
            variant="line"
            listLayout="fill"
            value={filter}
            onValueChange={(value) => {
              if (value === "all" || value === "task" || value === "deal") setFilter(value);
            }}
          >
            <div className="grid h-8 w-full md:w-fit">
              <TabsList aria-label="Assigned work type">
                <TabsTrigger value="all">All</TabsTrigger>
                <TabsTrigger value="task">Tasks</TabsTrigger>
                <TabsTrigger value="deal">Deals</TabsTrigger>
              </TabsList>
            </div>
          </Tabs>
        </div>
      )}
      {groups.length ? (
        <InboxGroups label="Assigned work" groups={groups} counted>
          {(item) => (
            <WorkRow key={item.record.entityId} item={item} organizationId={organizationId} />
          )}
        </InboxGroups>
      ) : (
        <ContentNotice icon={CheckCheck} title="Nothing assigned to you" />
      )}
      <div className="flex flex-wrap gap-2 max-md:empty:hidden">
        {tasks?.hasMore && filter !== "deal" && (
          <Button variant="ghost" size="sm" asChild>
            <Link to="/tasks" search={{ workspaceId: organizationId }}>
              All tasks <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
        )}
        {deals?.hasMore && filter !== "task" && (
          <Button variant="ghost" size="sm" asChild>
            <Link {...crmLink(organizationId, "deals")}>
              All deals <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
        )}
      </div>
    </div>
  );
}

function dealPlace(deal: OwnedDeal) {
  return [
    deal.companyName ?? "No company",
    deal.amount === null ? null : dealAmount(deal.amount, deal.currency),
  ]
    .filter(Boolean)
    .join(" · ");
}

function WorkRow({ item, organizationId }: { item: Work; organizationId: string }) {
  const task = item.kind === "task";
  const link = recordLink(organizationId, {
    entityType: item.kind,
    entityId: item.record.entityId,
    location: task ? item.record.projectEntityId : undefined,
  });
  const place = task ? item.record.projectName : dealPlace(item.record);
  const state = task ? taskStatusLabels[item.record.status] : item.record.stageName;
  return (
    <li className="min-w-0">
      <Item size="xs" asChild wrap="never">
        <IntentLink
          {...link}
          intent={{ organizationId, kind: "record", id: item.record.entityId }}
          data-inbox-row
        >
          <ItemMedia>
            {task ? (
              <TaskStatusIcon status={item.record.status} />
            ) : (
              <DealIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            )}
          </ItemMedia>
          <ItemContent>
            <div className="flex min-w-0">
              <ItemTitle>
                <span className="truncate">{item.record.title}</span>
                {/* Beside the title, so wide screens do not leave a gap before the columns. */}
                <span className="max-w-64 shrink-0 truncate text-xs font-normal text-muted-foreground max-md:hidden">
                  {place}
                </span>
              </ItemTitle>
            </div>
            <div className="md:hidden">
              <ItemDescription>
                {place} · {state}
              </ItemDescription>
            </div>
          </ItemContent>
          <span className="w-32 shrink-0 max-md:hidden">
            {task ? (
              <span className="text-xs text-muted-foreground">{state}</span>
            ) : (
              <Tag size="sm">{state}</Tag>
            )}
          </span>
          <span className="w-24 shrink-0 text-right">
            <DueDate
              value={due(item)}
              empty={task ? "No due date" : "No close date"}
              className="text-xs"
            />
          </span>
        </IntentLink>
      </Item>
    </li>
  );
}
