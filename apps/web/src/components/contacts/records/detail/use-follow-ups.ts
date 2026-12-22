import { useQuery } from "@tanstack/react-query";

import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { followUpsOptions } from "@/queries/contact-records/options";

export function useFollowUps(organizationId: string, entityId: string) {
  const apps = useOrganizationApps();
  const enabled = apps.enabled("tasks");
  const query = useQuery({ ...followUpsOptions(organizationId, entityId), enabled });
  return {
    enabled,
    ids: query.data?.tasks.map((task) => task.entityId),
    pending: enabled && !query.isFetched,
  };
}
