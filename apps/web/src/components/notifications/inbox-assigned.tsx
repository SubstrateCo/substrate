import { taskStatusLabels } from "@substrate/contracts/tasks";

import { useQuery } from "@tanstack/react-query";

import { dueGroups } from "./inbox-model";
import { InboxGroups, InboxLinkButton, InboxSectionFrame } from "./inbox-shell";
import { getAssignedTasks } from "@/api/tasks/requests";
import { ContentNotice } from "@/components/feedback/content-notice";
import { IntentLink } from "@/components/links/intent-link";
import { TaskStatusIcon } from "@/components/tasks/task-cues/task-status-icon";
import { useTaskPreviewFields } from "@/components/tasks/task-preview-fields";
import { DueDate } from "@/components/time/due-date";
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recordLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { queryKeys } from "@/queries/keys";
import { CheckCheck } from "lucide-react";

type AssignedTask = Awaited<ReturnType<typeof getAssignedTasks>>["items"][number];

export function AssignedWork({ today }: { today: string }) {
  const { organizationId } = useWorkspaceScope();
  const apps = useOrganizationApps();
  const tasksEnabled = apps.enabled("tasks");
  const taskQuery = useQuery({
    queryKey: [...queryKeys.responsible(organizationId), "tasks"],
    queryFn: ({ signal }) => getAssignedTasks({ data: { organizationId }, signal }),
    retry: false,
    enabled: tasksEnabled,
    meta: { refreshError: "Couldn’t refresh your tasks" },
  });
  const tasks = tasksEnabled ? resourceState(taskQuery).data : undefined;
  const display = useTaskPreviewFields();
  const items = tasks?.items ?? [];
  const groups =
    display.dueDate || !items.length
      ? dueGroups(items, (task) => task.dueDate, today)
      : [{ label: "Tasks", items: items.toSorted((a, b) => a.title.localeCompare(b.title)) }];
  const taskError = tasksEnabled && taskQuery.isError && !tasks;
  return (
    <InboxSectionFrame
      loading={tasksEnabled && taskQuery.isPending}
      loadingLabel="Loading your assigned work"
      failed={taskError}
      errorTitle="Couldn't load your work"
      onRetry={() => {
        if (tasksEnabled) void taskQuery.refetch();
      }}
      empty={!groups.length}
      emptyState={<ContentNotice icon={CheckCheck} title="Nothing assigned to you" />}
      footer={
        <div className="flex flex-wrap gap-2 max-md:empty:hidden">
          {tasks?.hasMore && (
            <InboxLinkButton
              link={{ to: "/tasks", search: { workspaceId: organizationId } }}
              label="All tasks"
              variant="ghost"
              arrow="right"
            />
          )}
        </div>
      }
    >
      <InboxGroups label="Assigned work" groups={groups} counted>
        {(item) => <WorkRow key={item.entityId} item={item} organizationId={organizationId} />}
      </InboxGroups>
    </InboxSectionFrame>
  );
}

function WorkRow({ item, organizationId }: { item: AssignedTask; organizationId: string }) {
  const display = useTaskPreviewFields();
  const detail = [
    display.project && item.projectName,
    display.status && taskStatusLabels[item.status],
  ]
    .filter(Boolean)
    .join(" · ");
  const link = recordLink(organizationId, {
    entityType: "task",
    entityId: item.entityId,
    location: item.projectEntityId,
  });
  return (
    <li className="min-w-0">
      <Item size="xs" asChild wrap="never">
        <IntentLink
          {...link}
          intent={{ organizationId, kind: "record", id: item.entityId }}
          data-inbox-row
        >
          {display.status && (
            <ItemMedia>
              <TaskStatusIcon status={item.status} />
            </ItemMedia>
          )}
          <ItemContent>
            <div className="flex min-w-0">
              <ItemTitle>
                <span className="truncate">{item.title}</span>
                {display.project && (
                  <span className="max-w-64 shrink-0 truncate text-xs font-normal text-muted-foreground max-md:hidden">
                    {item.projectName}
                  </span>
                )}
              </ItemTitle>
            </div>
            {detail && (
              <div className="md:hidden">
                <ItemDescription>{detail}</ItemDescription>
              </div>
            )}
          </ItemContent>
          {display.status && (
            <span className="w-32 shrink-0 max-md:hidden">
              <span className="text-xs text-muted-foreground">{taskStatusLabels[item.status]}</span>
            </span>
          )}
          {display.dueDate && (
            <span className="w-24 shrink-0 text-right">
              <DueDate value={item.dueDate} empty="No due date" className="text-xs" />
            </span>
          )}
        </IntentLink>
      </Item>
    </li>
  );
}
