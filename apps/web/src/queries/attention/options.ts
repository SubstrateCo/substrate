import { queryOptions } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { getAttention, getFocus } from "@/api/attention";

/** A new day can make work due without any change, so both reads repeat each minute. */
const dayRollover = { refetchInterval: 60_000, retry: false } as const;

/** What needs the account: the dock badge, the workspace switcher and each Inbox count. */
export const attentionOptions = (userId: string) =>
  queryOptions({
    queryKey: queryKeys.attention(userId),
    queryFn: ({ signal }) => getAttention(signal),
    refetchIntervalInBackground: true,
    ...dayRollover,
  });

/** The workspace's Focus rows other than agent work, which Needs you lists. */
export const focusOptions = (userId: string, organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.attentionFocus(userId, organizationId),
    queryFn: ({ signal }) => getFocus(organizationId, signal),
    ...dayRollover,
    meta: { refreshError: "Couldn’t refresh Focus" },
  });

export type Focus = Awaited<ReturnType<typeof getFocus>>;
