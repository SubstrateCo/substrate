import type { QueryClient } from "@tanstack/react-query";

import { createRealtimeCache } from "./cache";

export function testRealtimeCache(
  queryClient: QueryClient,
  options: Partial<Omit<Parameters<typeof createRealtimeCache>[0], "queryClient">> = {},
) {
  return createRealtimeCache({
    queryClient,
    organizationId: "org",
    userId: "user",
    revalidate: async () => {},
    ...options,
  });
}
