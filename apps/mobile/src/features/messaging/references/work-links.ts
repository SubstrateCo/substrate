import type { QueryClient, QueryKey } from "@tanstack/react-query";

import { queryKeys, type QueryScope } from "@/queries/keys";

/** The record domains whose detail views list a record's linked messages. */
const recordDomains = ["tasks", "crm", "contacts", "interactions"] as const;

/**
 * What linking or unlinking work on a message changes, as the web's `invalidateMessageWork`: the
 * linked work under messages, the views of the linked records that list their messages, the
 * records' discussions, and search. The rest of the workspace stays.
 */
export function workLinkTargets(scope: QueryScope, entityIds: readonly string[]): QueryKey[] {
  return [
    [...queryKeys.domain(scope, "messaging"), "context"],
    ...entityIds.flatMap((id) => [
      ...recordDomains.map((domain) => queryKeys.detail(scope, domain, id)),
      [...queryKeys.domain(scope, "discussions"), id],
    ]),
    queryKeys.domain(scope, "search"),
  ];
}

export function refreshWorkLinks(
  client: QueryClient,
  scope: QueryScope,
  entityIds: readonly string[],
) {
  return Promise.all(
    workLinkTargets(scope, entityIds).map((queryKey) => client.invalidateQueries({ queryKey })),
  );
}
