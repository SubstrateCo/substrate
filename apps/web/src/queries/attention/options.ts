import type { AttentionSummary } from "@substrate/contracts/attention";
import { readResult } from "@substrate/contracts/http-result";

import { queryOptions } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { api, type Api, type ApiData } from "@/api/client";

const pollMs = 60_000;
/** While live, other workspaces' Focus sources send attention hints; this repairs one that did not. */
const backstopMs = 10 * 60_000;

/**
 * A new day can make work due without any change. While realtime is not `live`, a read repeats
 * each minute. While it is, hints refresh it, and it reads again only a little after the next
 * local day starts, or after `backstop` when that comes first.
 */
function dayRolloverRefetch(live: boolean, now = new Date(), backstop = Infinity) {
  if (!live) return pollMs;
  const next = new Date(now);
  next.setHours(24, 0, 0, 0);
  return Math.min(next.getTime() - now.getTime() + 1_000, backstop);
}

/** Whether the summary counts only the connected workspace, whose own hints all reach it. */
function onlyConnected(summary: AttentionSummary | undefined, organizationId: string | null) {
  return (
    summary?.organizations.length === 1 &&
    summary.organizations[0]!.organizationId === organizationId
  );
}

/**
 * What needs the account: the dock badge, the workspace switcher and each Inbox count. While
 * realtime is `live`, hints refresh it, attention hints for the user's other workspaces too; a
 * user with several workspaces also reads it every 10 minutes in case a source sent none.
 */
export const attentionOptions = (userId: string, organizationId: string | null, live = false) =>
  queryOptions({
    queryKey: queryKeys.attention(userId),
    queryFn: ({ signal }) => readResult(api.attention.$get({}, { init: { signal } })),
    refetchInterval: (query) =>
      dayRolloverRefetch(
        live,
        new Date(),
        onlyConnected(query.state.data, organizationId) ? Infinity : backstopMs,
      ),
    refetchIntervalInBackground: true,
    retry: false,
  });

/** The workspace's Focus rows other than agent work, which Needs you lists. */
export const focusOptions = (userId: string, organizationId: string, live = false) =>
  queryOptions({
    queryKey: queryKeys.attentionFocus(userId, organizationId),
    queryFn: ({ signal }) =>
      readResult(api.attention.focus.$get({ query: { organizationId } }, { init: { signal } })),
    refetchInterval: () => dayRolloverRefetch(live),
    retry: false,
    meta: { refreshError: "Couldn’t refresh Focus" },
  });

export type Focus = ApiData<Api["attention"]["focus"]["$get"]>;
