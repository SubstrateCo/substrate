import { AuthError } from "@substrate/contracts/auth/error";
import { ApiError } from "@substrate/contracts/http-result";

import {
  QueryClient,
  type DefaultedQueryObserverOptions,
  type DefaultOptions,
  type QueryKey,
  type QueryObserverOptions,
} from "@tanstack/react-query";

import { realtimeGcTime, realtimeStaleTime } from "./realtime/stale-time";

/** Whether a failed read may succeed when sent again. */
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

type MutationDefaults = NonNullable<Parameters<QueryClient["defaultMutationOptions"]>[0]>;

export class AppQueryClient extends QueryClient {
  override defaultMutationOptions<T extends MutationDefaults>(options?: T): T {
    const defaults = super.defaultMutationOptions(options);
    // Realtime matches late echoes to keyed mutations. Other writes can release their
    // inputs and rollback snapshots soon after the last observer leaves.
    if (defaults.mutationKey || defaults.gcTime !== undefined) return defaults;
    return { ...defaults, gcTime: 5_000 };
  }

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
