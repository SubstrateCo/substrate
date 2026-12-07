import { taskStatusLabels } from "@substrate/contracts/tasks";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useId, useState, type ReactNode } from "react";

import { dueGroups, navigateInboxRows } from "./inbox-model";
import { getOwnedDeals } from "@/api/crm/requests";
import { getAssignedTasks } from "@/api/tasks/requests";
import { entityKinds } from "@/components/context/entity-kinds";
import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { dealAmount } from "@/components/records/record-kinds";
import { TaskStatusIcon } from "@/components/tasks/task-cues/task-status-icon";
import { DueDate } from "@/components/time/due-date";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { crmLink, recordLink, type RecordLink } from "@/lib/navigation/record-links";
import { queryKeys } from "@/queries/keys";
import { cn } from "cn";
import { ArrowRight, CheckCheck } from "lucide-react";

type AssignedTask = Awaited<ReturnType<typeof getAssignedTasks>>["items"][number];
type OwnedDeal = Awaited<ReturnType<typeof getOwnedDeals>>["items"][number];
type Work = { kind: "task"; task: AssignedTask } | { kind: "deal"; deal: OwnedDeal };
type Filter = "all" | Work["kind"];

const DealIcon = entityKinds.deal.icon;
const due = (work: Work) =>
  work.kind === "task" ? work.task.dueDate : work.deal.expectedCloseDate;

/** The viewer's open tasks and deals, for the inbox's Assigned view. */
export function AssignedWork({ today }: { today: string }) {
  const { organizationId } = useWorkspaceScope();
  const apps = useOrganizationApps();
  const tasksEnabled = apps.enabled("tasks");
  const crmEnabled = apps.enabled("crm");
  // Responsible keys refresh whenever a record's details change, such as its status or due date.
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
  // A failed refresh over loaded work is the query's toast, so only work that never loaded counts.
  const error =
    (tasksEnabled && taskQuery.isError && !taskQuery.data) ||
    (crmEnabled && dealQuery.isError && !dealQuery.data);
  const onRetry = () => {
    if (tasksEnabled) void taskQuery.refetch();
    if (crmEnabled) void dealQuery.refetch();
  };
  if (loading) return <LoadingState label="Loading your assigned work" variant="compact" />;
  const work: Work[] = [
    ...(tasks?.items ?? []).map((task) => ({ kind: "task" as const, task })),
    ...(deals?.items ?? []).map((deal) => ({ kind: "deal" as const, deal })),
  ];
  if (!work.length && error)
    return <ErrorState title="Couldn't load your work" onRetry={onRetry} />;
  // Undated work sorts last; otherwise the soonest date comes first, as each list arrives.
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
        <SegmentedControl
          aria-label="Assigned work type"
          value={filter}
          options={[
            { value: "all", label: "All" },
            { value: "task", label: "Tasks" },
            { value: "deal", label: "Deals" },
          ]}
          onValueChange={setFilter}
        />
      )}
      {groups.length ? (
        <section
          aria-label="Assigned work"
          className="grid min-w-0 gap-6"
          onKeyDown={navigateInboxRows}
        >
          {groups.map((group) => (
            <WorkGroup key={group.label} label={group.label} count={group.items.length}>
              {group.items.map((item) =>
                item.kind === "task" ? (
                  <TaskRow
                    key={item.task.entityId}
                    task={item.task}
                    organizationId={organizationId}
                  />
                ) : (
                  <DealRow
                    key={item.deal.entityId}
                    deal={item.deal}
                    organizationId={organizationId}
                  />
                ),
              )}
            </WorkGroup>
          ))}
        </section>
      ) : (
        <ContentNotice icon={CheckCheck} title="Nothing assigned to you" />
      )}
      <div className="flex flex-wrap gap-2">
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

function WorkGroup({
  label,
  count,
  children,
}: {
  label: string;
  count: number;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="grid min-w-0 gap-1">
      <Heading level={2} variant="label" id={headingId} className="px-2.5">
        {label} <span className="tabular-nums">{count}</span>
      </Heading>
      <ul aria-labelledby={headingId} className="grid min-w-0 gap-px">
        {children}
      </ul>
    </section>
  );
}

function TaskRow({ task, organizationId }: { task: AssignedTask; organizationId: string }) {
  const status = taskStatusLabels[task.status];
  return (
    <WorkRow
      link={recordLink(organizationId, {
        entityType: "task",
        entityId: task.entityId,
        location: task.projectEntityId,
      })}
      icon={<TaskStatusIcon status={task.status} />}
      title={task.title}
      state={<span className="text-xs text-muted-foreground">{status}</span>}
      place={task.projectName}
      due={<DueDate value={task.dueDate} empty="No due date" className="text-xs" />}
      summary={`${task.projectName} · ${status}`}
    />
  );
}

function DealRow({ deal, organizationId }: { deal: OwnedDeal; organizationId: string }) {
  const place = [
    deal.companyName ?? "No company",
    deal.amount === null ? null : dealAmount(deal.amount, deal.currency),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <WorkRow
      link={recordLink(organizationId, { entityType: "deal", entityId: deal.entityId })}
      icon={<DealIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
      title={deal.title}
      state={<Tag size="sm">{deal.stageName}</Tag>}
      place={place}
      due={<DueDate value={deal.expectedCloseDate} empty="No close date" className="text-xs" />}
      summary={`${place} · ${deal.stageName}`}
    />
  );
}

function WorkRow({
  link,
  icon,
  title,
  state,
  place,
  due: dueDate,
  summary,
}: {
  link: RecordLink;
  icon: ReactNode;
  title: string;
  state: ReactNode;
  place: string;
  due: ReactNode;
  /** The place and state as one line, for narrow screens without columns. */
  summary: string;
}) {
  return (
    <li className="min-w-0">
      {/* oxlint-disable-next-line shadcn/no-restyle -- Columns stay on one line; narrow screens drop them. */}
      <Item size="xs" asChild className="flex-nowrap">
        <Link {...link} data-inbox-row>
          <ItemMedia>{icon}</ItemMedia>
          <ItemContent className="min-w-0">
            <ItemTitle className="max-w-full min-w-0">
              <span className="truncate">{title}</span>
              {/* Beside the title, so wide screens do not leave a gap before the columns. */}
              <span className="max-w-64 shrink-0 truncate text-xs font-normal text-muted-foreground max-md:hidden">
                {place}
              </span>
            </ItemTitle>
            <ItemDescription className="md:hidden">{summary}</ItemDescription>
          </ItemContent>
          <span className="w-32 shrink-0 max-md:hidden">{state}</span>
          <span className="w-24 shrink-0 text-right">{dueDate}</span>
        </Link>
      </Item>
    </li>
  );
}
