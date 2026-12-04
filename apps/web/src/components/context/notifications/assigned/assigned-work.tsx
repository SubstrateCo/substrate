import { useQuery } from "@tanstack/react-query";

import { InboxAssigned } from "./inbox-assigned";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { assignedTasksOptions, ownedDealsOptions } from "@/queries/records/responsible";

/** The viewer's open tasks and deals, for the inbox's Assigned view. */
export function AssignedWork({ today }: { today: string }) {
  const { organizationId } = useWorkspaceScope();
  const apps = useOrganizationApps();
  const tasksEnabled = apps.enabled("tasks");
  const crmEnabled = apps.enabled("crm");
  const tasks = useQuery({ ...assignedTasksOptions(organizationId), enabled: tasksEnabled });
  const deals = useQuery({ ...ownedDealsOptions(organizationId), enabled: crmEnabled });
  return (
    <InboxAssigned
      tasks={tasksEnabled ? (tasks.data ?? { items: [], hasMore: false }) : undefined}
      deals={crmEnabled ? (deals.data ?? { items: [], hasMore: false }) : undefined}
      today={today}
      organizationId={organizationId}
      loading={(tasksEnabled && tasks.isPending) || (crmEnabled && deals.isPending)}
      error={(tasksEnabled && tasks.isError) || (crmEnabled && deals.isError)}
      onRetry={() => {
        if (tasksEnabled) void tasks.refetch();
        if (crmEnabled) void deals.refetch();
      }}
    />
  );
}
