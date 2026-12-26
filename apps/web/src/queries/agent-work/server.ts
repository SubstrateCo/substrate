import {
  earliestRefresh,
  type AgentActivityView,
  type AgentConversationWorkView,
  type AgentNeedsYou,
  type AgentRoutineView,
  type AgentStatusView,
  type AgentWorkTurnView,
} from "@substrate/contracts/agent-work";
import { readResult } from "@substrate/contracts/http-result";

import {
  infiniteQueryOptions,
  queryOptions,
  skipToken,
  type InfiniteData,
} from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { api } from "@/api/client";

const routes = api["agent-work"];

/**
 * Reads a route whose result holds deep recursive JSON (such as harness usage or stored tool
 * proposals) that exceeds the type checker's comparison depth, so the caller names the result.
 */
export const readWorkResult = <T>(response: Promise<unknown>) =>
  // SAFETY: each caller names the contract type its route returns.
  readResult<T>(response as Promise<never>);

const fallbackPollMs = 30_000;
/** Timers wrap a delay above 2^31 - 1 ms to 0; a later read computes the rest of the wait. */
const maxRefetchMs = 6 * 60 * 60_000;

/**
 * While realtime is not `live`, agent work polls. While it is, hints refresh agent work, and a view
 * reads again only when the server says it changes by time alone, a little after that time, and
 * at the latest after `maxRefetchMs`.
 */
export function agentWorkRefetch<T>(live: boolean, refreshInMs: (data: T) => number | null) {
  return (query: { state: { data: T | undefined; dataUpdatedAt: number } }) => {
    if (!live) return fallbackPollMs;
    const { data, dataUpdatedAt } = query.state;
    const due = data === undefined ? null : refreshInMs(data);
    if (due === null) return false;
    return Math.min(maxRefetchMs, Math.max(1_000, dataUpdatedAt + due + 1_000 - Date.now()));
  };
}

/** Device online changes and request expiry hint or carry `refreshInMs`; see `agentWorkRefetch`. */
export const agentStatusOptions = (userId: string, organizationId: string, live = false) =>
  queryOptions({
    queryKey: queryKeys.agentWorkStatus(userId, organizationId),
    queryFn:
      userId && organizationId
        ? ({ signal }) =>
            readResult(routes.status.$get({ query: { organizationId } }, { init: { signal } }))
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
        ? ({ signal }) =>
            readWorkResult<AgentNeedsYou>(
              routes["needs-you"].$get({ query: { organizationId } }, { init: { signal } }),
            )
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
      ? ({ signal }) =>
          readWorkResult<AgentConversationWorkView>(
            routes.conversations[":id"].work.$get(
              { param: { id: conversationId }, query: { organizationId } },
              { init: { signal } },
            ),
          )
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
      ? ({ signal }) =>
          readWorkResult<AgentWorkTurnView>(
            routes.turns[":id"].$get(
              { param: { id: turnId }, query: { organizationId } },
              { init: { signal } },
            ),
          )
      : skipToken,
    retry: false,
  });

export const agentActivityOptions = (userId: string, organizationId: string, agentId: string) =>
  infiniteQueryOptions({
    queryKey: queryKeys.agentWorkActivity(userId, organizationId, agentId),
    queryFn: userId
      ? ({ pageParam, signal }: { pageParam: string | undefined; signal: AbortSignal }) =>
          readWorkResult<AgentActivityView>(
            routes.agents[":id"].activity.$get(
              { param: { id: agentId }, query: { organizationId, cursor: pageParam } },
              { init: { signal } },
            ),
          )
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
      ? ({ signal }): Promise<AgentRoutineView[]> =>
          readResult(
            routes.agents[":id"].routines.$get(
              { param: { id: agentId }, query: { organizationId } },
              { init: { signal } },
            ),
          )
      : skipToken,
    retry: false,
    meta: { refreshError: "Couldn’t refresh routines" },
  });

export const subscriptionsOptions = (userId: string, organizationId: string, agentId: string) =>
  queryOptions({
    queryKey: queryKeys.agentWorkSubscriptions(userId, organizationId, agentId),
    queryFn: userId
      ? ({ signal }) =>
          readResult(
            routes.subscriptions.$get(
              { query: { organizationId, userAgentId: agentId } },
              { init: { signal } },
            ),
          )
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
      pageParam: { agentId: string; cursor: string | undefined }[] | undefined;
      signal: AbortSignal;
    }) =>
      Promise.all(
        (pageParam ?? agentIds.map((agentId) => ({ agentId, cursor: undefined }))).map(
          async ({ agentId, cursor }) => ({
            agentId,
            activity: await readWorkResult<AgentActivityView>(
              routes.agents[":id"].activity.$get(
                {
                  param: { id: agentId },
                  query: { organizationId, cursor, since, sessionKind: "routine" },
                },
                { init: { signal } },
              ),
            ),
          }),
        ),
      ),
    initialPageParam: undefined,
    getNextPageParam: (page) => {
      const next = page.flatMap(({ agentId, activity }) =>
        activity.nextCursor ? [{ agentId, cursor: activity.nextCursor }] : [],
      );
      return next.length ? next : undefined;
    },
    enabled: !!userId && agentIds.length > 0,
    retry: false,
    meta: { refreshError: "Couldn't refresh routine runs" },
    refetchInterval: agentWorkRefetch(
      live,
      (data: InfiniteData<{ agentId: string; activity: AgentActivityView }[]>) =>
        earliestRefresh((data.pages[0] ?? []).map(({ activity }) => activity.refreshInMs)),
    ),
  });
