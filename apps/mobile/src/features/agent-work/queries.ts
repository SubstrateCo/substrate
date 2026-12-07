import {
  earliestRefresh,
  type AgentActivityView,
  type AgentStatusView,
} from "@substrate/contracts/agent-work";
import { agentWorkRefetch } from "@substrate/contracts/agent-work/presentation/refetch";
import {
  loadRoutinePage,
  nextRoutineCursor,
  type RoutineActivityPage,
  type RoutineCursor,
} from "@substrate/contracts/agent-work/presentation/routines/activity";

import {
  infiniteQueryOptions,
  queryOptions,
  skipToken,
  type InfiniteData,
} from "@tanstack/react-query";

import { agentWorkRequests } from "./api";
import { agentWorkKeys } from "./keys";
import type { QueryScope } from "@/queries/keys";

/**
 * Device online changes and request expiry hint or carry `refreshInMs`. While realtime is not
 * `live` it polls, as on the web (`agentWorkRefetch`).
 */
export const agentStatusOptions = (scope: QueryScope, live: boolean) =>
  queryOptions({
    queryKey: agentWorkKeys.status(scope),
    queryFn: scope.userId
      ? ({ signal }) => agentWorkRequests.status({ organizationId: scope.organizationId }, signal)
      : skipToken,
    retry: false,
    refetchInterval: agentWorkRefetch(live, (views: AgentStatusView[]) =>
      earliestRefresh(views.map((view) => view.refreshInMs)),
    ),
  });

export const conversationWorkOptions = (scope: QueryScope, conversationId: string) =>
  queryOptions({
    queryKey: agentWorkKeys.conversation(scope, conversationId),
    queryFn: scope.userId
      ? ({ signal }) =>
          agentWorkRequests.conversationWork(
            { organizationId: scope.organizationId, conversationId },
            signal,
          )
      : skipToken,
    retry: false,
  });

export const turnOptions = (scope: QueryScope, turnId: string) =>
  queryOptions({
    queryKey: agentWorkKeys.turn(scope, turnId),
    queryFn:
      scope.userId && turnId
        ? ({ signal }) =>
            agentWorkRequests.turn({ organizationId: scope.organizationId, turnId }, signal)
        : skipToken,
    retry: false,
  });

/** Current work and history pages. Reads again when queued work becomes due. */
export const agentActivityOptions = (scope: QueryScope, agentId: string, live: boolean) =>
  infiniteQueryOptions({
    queryKey: agentWorkKeys.activity(scope, agentId),
    queryFn: ({ pageParam, signal }: { pageParam: string | undefined; signal: AbortSignal }) =>
      agentWorkRequests.activity(
        { organizationId: scope.organizationId, agentId, cursor: pageParam },
        signal,
      ),
    initialPageParam: undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: !!scope.userId,
    retry: false,
    refetchInterval: agentWorkRefetch(
      live,
      (data: InfiniteData<AgentActivityView>) => data.pages[0]?.refreshInMs ?? null,
    ),
  });

export const routinesOptions = (scope: QueryScope, agentId: string) =>
  queryOptions({
    queryKey: agentWorkKeys.routines(scope, agentId),
    queryFn: scope.userId
      ? ({ signal }) =>
          agentWorkRequests.routines({ organizationId: scope.organizationId, agentId }, signal)
      : skipToken,
    retry: false,
  });

export const subscriptionsOptions = (scope: QueryScope, agentId: string) =>
  queryOptions({
    queryKey: agentWorkKeys.subscriptions(scope, agentId),
    queryFn: scope.userId
      ? ({ signal }) =>
          agentWorkRequests.subscriptions(
            { organizationId: scope.organizationId, userAgentId: agentId },
            signal,
          )
      : skipToken,
    retry: false,
  });

/** Routine runs of every agent, a page per agent at a time, from `since`. */
export const routineOverviewOptions = (
  scope: QueryScope,
  agentIds: readonly string[],
  since: string | undefined,
  live: boolean,
) =>
  infiniteQueryOptions({
    queryKey: agentWorkKeys.routineOverview(scope, agentIds, since),
    queryFn: ({
      pageParam,
      signal,
    }: {
      pageParam: RoutineCursor | undefined;
      signal: AbortSignal;
    }): Promise<RoutineActivityPage> =>
      loadRoutinePage(agentIds, pageParam, (agentId, cursor) =>
        agentWorkRequests.activity(
          { organizationId: scope.organizationId, agentId, cursor, since, sessionKind: "routine" },
          signal,
        ),
      ),
    initialPageParam: undefined,
    getNextPageParam: nextRoutineCursor,
    enabled: !!scope.userId && agentIds.length > 0,
    retry: false,
    refetchInterval: agentWorkRefetch(live, (data: InfiniteData<RoutineActivityPage>) =>
      earliestRefresh((data.pages[0] ?? []).map(({ activity }) => activity.refreshInMs)),
    ),
  });
