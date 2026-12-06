import type { QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { realtimeHealth } from "../realtime/health";

/**
 * Refreshes what an interface script's write tool may have changed. The script reads its own
 * writes through tool calls, not this cache. While realtime is live, the write's hints refresh
 * the views it changed; otherwise every view of the workspace is read again.
 */
export function refreshAfterInterfaceWrite(
  client: QueryClient,
  organizationId: string,
  health = realtimeHealth,
) {
  if (health.isLive(organizationId)) return Promise.resolve();
  return client.invalidateQueries({ queryKey: queryKeys.organization(organizationId) });
}
