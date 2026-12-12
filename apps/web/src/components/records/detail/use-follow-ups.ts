import { useQuery } from "@tanstack/react-query";

import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { followUpsOptions } from "@/queries/crm/options";

/** Follow-ups are tasks made from CRM records, so they need both apps. */
export function useFollowUps(organizationId: string, entityId: string) {
  const apps = useOrganizationApps();
  const enabled = apps.enabled("crm") && apps.enabled("tasks");
  const query = useQuery({ ...followUpsOptions(organizationId, entityId), enabled });
  return {
    enabled,
    ids: query.data?.tasks.map((task) => task.entityId),
    pending: enabled && !query.isFetched,
  };
}
