import type { ReadRelationsInput, RelationValues } from "@substrate/contracts/objects/relations";
import type { WorkspaceIdentity } from "@substrate/contracts/workspace";

import { queryOptions } from "@tanstack/react-query";

import { cachedQuery, startsInAnyOrganization } from "../cached-data";
import { queryKeys } from "../keys";
import { loadRelationValues, searchRelationPeople } from "@/api/relation-values";

export function relationPeopleOptions(
  { organizationId, userId }: WorkspaceIdentity,
  query: string,
) {
  return queryOptions({
    queryKey: [...queryKeys.context(organizationId), "relation-people", userId, query],
    queryFn: ({ signal }) =>
      searchRelationPeople({ data: { organizationId, query, limit: 30 }, signal }),
    retry: false,
    gcTime: 0,
  });
}

export function relationValuesOptions({
  organizationId,
  userId,
  objectKey,
  entityId,
}: WorkspaceIdentity & ReadRelationsInput) {
  return queryOptions<RelationValues>({
    queryKey: [
      ...queryKeys.related(organizationId, entityId),
      "relation-values",
      userId,
      objectKey,
    ],
    queryFn: ({ signal }) =>
      loadRelationValues({ data: { organizationId, objectKey, entityId }, signal }),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}

export const relationValuesCache = cachedQuery<typeof relationValuesOptions>({
  owns: (key) =>
    startsInAnyOrganization(key, queryKeys.related("")) && key.at(-3) === "relation-values",
  shows: (data) => ({
    links: Object.values(data.values).flatMap((value) =>
      Array.isArray(value) ? value.map((item) => item.entityId) : [],
    ),
  }),
});
