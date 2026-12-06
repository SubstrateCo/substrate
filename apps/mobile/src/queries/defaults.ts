import type { DefaultOptions } from "@tanstack/react-query";

/**
 * The app's query defaults. Returning to the app or the network reconnects realtime, and its
 * ready rechecks every account query, so focus and reconnect do not read them first.
 */
export const queryDefaults = {
  queries: {
    staleTime: 15_000,
    retry: 1,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  },
  mutations: { retry: false, networkMode: "always" },
} satisfies DefaultOptions;
