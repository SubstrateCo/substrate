import {
  earliestRefresh,
  type AgentNeedsYou,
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

import { queryKeys } from "../keys";
import { getNeedsYou, listAgentStatus } from "@/api/agent-work/requests";
import { listRoutines } from "@/api/agent-work/routines";
import { listSubscriptions } from "@/api/agent-work/subscriptions";
import { getAgentActivity, getConversationWork, getTurn } from "@/api/agent-work/work";

/** Device online changes and request expiry hint or carry `refreshInMs`; see `agentWorkRefetch`. */
export const agentStatusOptions = (userId: string, organizationId: string, live = false) =>
  queryOptions({
    queryKey: queryKeys.agentWorkStatus(userId, organizationId),
    queryFn:
      userId && organizationId
        ? ({ signal }) => listAgentStatus({ data: { organizationId }, signal })
        : skipToken,
    retry: false,
    refetchInterval: agentWorkRefetch(live, (views: AgentStatusView[]) =>
      earliestRefresh(views.map((view) => view.refreshInMs)),
    ),
  });

/**
 * Reads again when a listed request expires. Only a view that must stay current without realtime
 * passes `live`; the others never poll.
 */
export const needsYouOptions = (
  userId: string,
  organizationId: string | null | undefined,
  live = true,
) =>
  queryOptions({
    queryKey: queryKeys.agentWorkNeedsYou(userId, organizationId ?? ""),
    queryFn:
      userId && organizationId
        ? ({ signal }) => getNeedsYou({ data: { organizationId }, signal })
        : skipToken,
    retry: false,
    meta: { refreshError: "Couldn't refresh Needs you" },
    refetchInterval: agentWorkRefetch(live, (needsYou: AgentNeedsYou) => needsYou.refreshInMs),
  });

export const conversationWorkOptions = (
  userId: string,
  organizationId: string,
  conversationId: string,
) =>
  queryOptions({
    queryKey: queryKeys.agentWorkConversation(userId, organizationId, conversationId),
    queryFn: userId
      ? ({ signal }) => getConversationWork({ data: { organizationId, conversationId }, signal })
      : skipToken,
    retry: false,
  });

export const conversationRequestsOptions = (
  userId: string,
  organizationId: string,
  conversationId: string,
) =>
  queryOptions({
    ...conversationWorkOptions(userId, organizationId, conversationId),
    select: (work) => work.requests,
  });

export const turnOptions = (userId: string, organizationId: string, turnId: string) =>
  queryOptions({
    queryKey: queryKeys.agentWorkTurn(userId, organizationId, turnId),
    queryFn: userId
      ? ({ signal }) => getTurn({ data: { organizationId, turnId }, signal })
      : skipToken,
    retry: false,
  });

export const agentActivityOptions = (userId: string, organizationId: string, agentId: string) =>
  infiniteQueryOptions({
    queryKey: queryKeys.agentWorkActivity(userId, organizationId, agentId),
    queryFn: userId
      ? ({ pageParam, signal }: { pageParam: string | undefined; signal: AbortSignal }) =>
          getAgentActivity({ data: { organizationId, agentId, cursor: pageParam }, signal })
      : skipToken,
    initialPageParam: undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: false,
    meta: { refreshError: "Couldn’t refresh work" },
  });

export const routinesOptions = (userId: string, organizationId: string, agentId: string) =>
  queryOptions({
    queryKey: queryKeys.agentWorkRoutines(userId, organizationId, agentId),
    queryFn: userId
      ? ({ signal }) => listRoutines({ data: { organizationId, agentId }, signal })
      : skipToken,
    retry: false,
    meta: { refreshError: "Couldn’t refresh routines" },
  });

export const subscriptionsOptions = (userId: string, organizationId: string, agentId: string) =>
  queryOptions({
    queryKey: queryKeys.agentWorkSubscriptions(userId, organizationId, agentId),
    queryFn: userId
      ? ({ signal }) =>
          listSubscriptions({ data: { organizationId, userAgentId: agentId }, signal })
      : skipToken,
    retry: false,
    meta: { refreshError: "Couldn’t refresh subscriptions" },
  });

export const routineOverviewOptions = (
  userId: string,
  organizationId: string,
  agentIds: string[],
  since?: string,
  live = false,
) =>
  infiniteQueryOptions({
    queryKey: queryKeys.routineOverview(userId, organizationId, agentIds, since),
    queryFn: ({
      pageParam,
      signal,
    }: {
      pageParam: RoutineCursor | undefined;
      signal: AbortSignal;
    }): Promise<RoutineActivityPage> =>
      loadRoutinePage(agentIds, pageParam, (agentId, cursor) =>
        getAgentActivity({
          data: { organizationId, agentId, cursor, since, sessionKind: "routine" },
          signal,
        }),
      ),
    initialPageParam: undefined,
    getNextPageParam: nextRoutineCursor,
    enabled: !!userId && agentIds.length > 0,
    retry: false,
    meta: { refreshError: "Couldn't refresh routine runs" },
    refetchInterval: agentWorkRefetch(live, (data: InfiniteData<RoutineActivityPage>) =>
      earliestRefresh((data.pages[0] ?? []).map(({ activity }) => activity.refreshInMs)),
    ),
  });
