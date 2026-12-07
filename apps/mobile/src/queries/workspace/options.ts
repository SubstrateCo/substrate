import { queryOptions, skipToken } from "@tanstack/react-query";

import { queryKeys, type QueryScope } from "../keys";
import { attentionRefetchMs, needsYouRefetchMs } from "@/features/workspace/refresh";
import { workspaceRequests } from "@/features/workspace/requests";

/**
 * The workspace's enabled apps: the one read behind navigation, app gates, and every screen that
 * asks whether an app is on. Organization hints refresh it.
 */
export const workspaceAppsOptions = (scope: QueryScope) =>
  queryOptions({
    queryKey: queryKeys.apps(scope),
    queryFn: ({ signal }) =>
      workspaceRequests.apps({ organizationId: scope.organizationId }, signal),
    staleTime: 30_000,
    retry: false,
  });

/** What needs the account: the Inbox dot and the app icon badge. Hints refresh it while open. */
export const attentionOptions = (scope: QueryScope) =>
  queryOptions({
    queryKey: queryKeys.attention(scope.userId),
    queryFn: ({ signal }) => workspaceRequests.attention(signal),
    refetchInterval: (query) =>
      attentionRefetchMs(new Date(), query.state.data, scope.organizationId),
    retry: false,
  });

/** The owner's agent requests and stopped work. Agent-work hints refresh it. */
export const needsYouOptions = (scope: QueryScope) =>
  queryOptions({
    queryKey: queryKeys.needsYou(scope),
    queryFn: scope.userId
      ? ({ signal }) => workspaceRequests.needsYou({ organizationId: scope.organizationId }, signal)
      : skipToken,
    refetchInterval: (query) => needsYouRefetchMs(Date.now(), query.state),
    retry: false,
  });

/** The type and container of records that a link names only by id. */
export const recordLabelsOptions = (scope: QueryScope, ids: string[]) =>
  queryOptions({
    queryKey: queryKeys.recordLabels(scope, ids),
    queryFn: ({ signal }) =>
      workspaceRequests.recordLabels({ organizationId: scope.organizationId, ids }, signal),
    retry: false,
  });
