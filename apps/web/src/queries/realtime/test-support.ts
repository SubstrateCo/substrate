import type { RealtimeEvent, RealtimeReplay } from "@substrate/contracts/realtime";

import type { QueryClient } from "@tanstack/react-query";

import { createRealtimeCache } from "./cache";

type Change = Extract<RealtimeEvent, { type: "change" }>;

export const testChange = (
  detail: Omit<Change, "version" | "type" | "id" | "organizationId">,
): Change => ({
  version: 1,
  type: "change",
  id: crypto.randomUUID(),
  organizationId: "org",
  ...detail,
});

/** A page clock that moves forward on every reading, so reads and ready never share an instant. */
function pageClock() {
  let time = 0;
  return () => ++time;
}

export function testRealtimeCache(
  queryClient: QueryClient,
  options: Partial<Omit<Parameters<typeof createRealtimeCache>[0], "queryClient">> = {},
) {
  return createRealtimeCache({
    queryClient,
    organizationId: "org",
    userId: "user",
    revalidate: async () => {},
    now: pageClock(),
    ...options,
  });
}

/** A ready from a server that replayed everything since long before the test's reads. */
export function coveredReady(
  replay: Partial<RealtimeReplay> = {},
): Extract<RealtimeEvent, { type: "ready" }> {
  return {
    version: 1,
    type: "ready",
    replay: { coveredMs: Number.MAX_SAFE_INTEGER, changes: [], ...replay },
  };
}
