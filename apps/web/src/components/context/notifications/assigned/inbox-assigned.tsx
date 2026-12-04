import { taskStatusLabels } from "@substrate/contracts/tasks";

import { Link } from "@tanstack/react-router";

import { useId, useState, type ReactNode } from "react";

import { navigateInboxRows } from "../inbox-navigation";
import { dueGroups } from "./due-groups";
import type { getOwnedDeals } from "@/api/crm/requests";
import type { getAssignedTasks } from "@/api/tasks/requests";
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
import { crmLink, recordLink, type RecordLink } from "@/lib/navigation/record-links";
import { ArrowRight, CheckCheck } from "lucide-react";

type AssignedTask = Awaited<ReturnType<typeof getAssignedTasks>>["items"][number];
type OwnedDeal = Awaited<ReturnType<typeof getOwnedDeals>>["items"][number];
type Work = { kind: "task"; task: AssignedTask } | { kind: "deal"; deal: OwnedDeal };
type Filter = "all" | "task" | "deal";

const DealIcon = entityKinds.deal.icon;
const due = (work: Work) =>
  work.kind === "task" ? work.task.dueDate : work.deal.expectedCloseDate;

export function InboxAssigned({
  tasks,
  deals,
  today,
  organizationId,
  loading,
  error,
  onRetry,
}: {
  /** Undefined when the Tasks app is off. */
  tasks?: { items: AssignedTask[]; hasMore: boolean };
  /** Undefined when the CRM app is off. */
  deals?: { items: OwnedDeal[]; hasMore: boolean };
  today: string;
  organizationId: string;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
}) {
  const [filter, setFilter] = useState<Filter>("all");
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
    <div className="grid w-full min-w-0 content-start gap-4">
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
        <ContentNotice
          icon={CheckCheck}
          title="Nothing assigned to you"
          description="Open tasks assigned to you and deals you own appear here."
        />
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
