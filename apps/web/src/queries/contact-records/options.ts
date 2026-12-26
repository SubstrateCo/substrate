import { queryOptions } from "@tanstack/react-query";

import { cachedQuery, startsInAnyOrganization } from "../cached-data";
import { queryKeys } from "../keys";
import { getFollowUps } from "@/api/contacts/requests";

export const followUpsOptions = (organizationId: string, entityId: string) =>
  queryOptions({
    queryKey: queryKeys.contactFollowUps(organizationId, entityId),
    meta: { refreshError: "Couldn’t refresh follow-ups" },
    queryFn: ({ signal }) => getFollowUps({ data: { organizationId, entityId }, signal }),
    retry: false,
  });
export const followUpsCache = cachedQuery<typeof followUpsOptions>({
  owns: (queryKey) => startsInAnyOrganization(queryKey, queryKeys.contactFollowUps("")),
});
