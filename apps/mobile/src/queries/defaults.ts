import { ApiError } from "@substrate/contracts/http-result";

import type { DefaultOptions } from "@tanstack/react-query";

import { CompatibilityBlockedError } from "../api/compatibility-state";

/**
 * The app's query defaults. Returning to the app or the network reconnects realtime, and its
 * ready rechecks every account query, so focus and reconnect do not read them first.
 */
export const queryDefaults = {
  queries: {
    staleTime: 15_000,
    retry: (failureCount, error) =>
      !(error instanceof CompatibilityBlockedError) &&
      !(error instanceof ApiError && (error.status === 429 || error.status === 503)) &&
      failureCount < 1,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  },
  mutations: { retry: false, networkMode: "always" },
} satisfies DefaultOptions;
