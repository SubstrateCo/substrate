import { useQuery } from "@tanstack/react-query";

import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { followUpsOptions } from "@/queries/crm/options";

/** Follow-ups are tasks made from CRM records, so they need both apps. */
export function useFollowUpsEnabled() {
  const apps = useOrganizationApps();
  return apps.enabled("crm") && apps.enabled("tasks");
}

/** The open follow-up tasks, which the Follow-ups section lists instead of Linked records. */
export function useFollowUpIds(entityId: string) {
  const { organizationId } = useWorkspaceScope();
  const enabled = useFollowUpsEnabled();
  const query = useQuery({ ...followUpsOptions(organizationId, entityId), enabled });
  return query.data?.tasks.map((task) => task.entityId);
}
