import { ApiError } from "@substrate/contracts/http-result";

import {
  QueryClient,
  type DefaultedQueryObserverOptions,
  type DefaultOptions,
  type QueryKey,
  type QueryObserverOptions,
} from "@tanstack/react-query";

import { realtimeGcTime, realtimeStaleTime } from "./realtime/stale-time";
import { AuthError } from "@/api/auth/error";

/**
 * Whether a failed read may succeed when sent again. A client error (4xx) from the API or the auth
 * client, such as a denial, a missing record or invalid input, is not retried. Rate limits and
 * admission outages also wait for a later user action instead of retrying during the cooldown.
 */
function retriable(error: Error) {
  const status = error instanceof ApiError || error instanceof AuthError ? error.status : undefined;
  if (status === 429 || status === 503) return false;
  if (status === undefined || status < 400 || status >= 500) return true;
  return status === 408;
}

/**
 * Query defaults for the app's client. A reconnect does not refetch: the realtime resync that
 * follows it reads every active query again.
 */
export const queryDefaults = {
  staleTime: realtimeStaleTime,
  retry: (failureCount: number, error: Error) => failureCount < 1 && retriable(error),
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
} satisfies DefaultOptions["queries"];

/**
 * The app's query client. TanStack takes `gcTime` only as a number, so the client sets it per
 * query key here: bounded views that hints keep current stay cached 30 minutes once unobserved
 * (`realtimeGcTime`). A query that sets its own `gcTime` keeps it.
 */
export class AppQueryClient extends QueryClient {
  override defaultQueryOptions<
    TQueryFnData,
    TError,
    TData,
    TQueryData,
    TQueryKey extends QueryKey,
    TPageParam,
  >(
    options:
      | QueryObserverOptions<TQueryFnData, TError, TData, TQueryData, TQueryKey, TPageParam>
      | DefaultedQueryObserverOptions<TQueryFnData, TError, TData, TQueryData, TQueryKey>,
  ): DefaultedQueryObserverOptions<TQueryFnData, TError, TData, TQueryData, TQueryKey> {
    const defaulted = super.defaultQueryOptions(options);
    if (defaulted.gcTime === undefined) {
      const gcTime = realtimeGcTime(defaulted.queryKey);
      if (gcTime !== undefined) defaulted.gcTime = gcTime;
    }
    return defaulted;
  }
}
