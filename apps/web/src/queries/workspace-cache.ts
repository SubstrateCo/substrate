import type { CacheDomain } from "@substrate/contracts/workspace-cache";

import { onlineManager, partialMatchKey, type QueryClient } from "@tanstack/react-query";

import { workspaceCacheBridge } from "@/lib/desktop/bridges";
import { messageContextChanged } from "@/queries/context/empty-context";
import { queryKeys } from "@/queries/keys";
import { recheckPrivate } from "@/queries/realtime/access/private-access";

export const workspaceCacheAvailable = () => !!workspaceCacheBridge();

export async function recoverDeviceCache() {
  const bridge = workspaceCacheBridge();
  if (!bridge) throw new Error("Device recovery requires the desktop app.");
  await bridge.recover();
}

export async function clearDownloadedMedia() {
  const bridge = workspaceCacheBridge();
  if (!bridge) throw new Error("Open the desktop app to clear downloaded images.");
  await bridge.clearMedia();
}

export async function workspaceCacheStats(organizationId: string) {
  const bridge = workspaceCacheBridge();
  if (!bridge) return { messaging: 0, projects: 0, available: false };
  return bridge.stats({ organizationId });
}

/** Retire disk copies immediately on access changes, even if there are no mounted queries. */
export async function forgetWorkspaceCache(organizationId: string | null) {
  if (!organizationId) return;
  await workspaceCacheBridge()
    ?.clear({ organizationId })
    .catch(() => {
      // Authorization is rechecked on every disk hit. Cleanup failure must not block revocation.
      console.warn("Could not remove saved workspace data.");
    });
}

export async function refreshWorkspaceCache(
  client: QueryClient,
  organizationId: string,
  domain?: CacheDomain,
) {
  if (!onlineManager.isOnline()) throw new Error("Connect to refresh saved data.");
  if (client.isMutating()) throw new Error("Wait for pending changes to finish.");
  const prefixes = [
    ...(domain === "projects"
      ? []
      : [queryKeys.messaging(organizationId), queryKeys.messageTargets(organizationId)]),
    ...(domain === "messaging" ? [] : [queryKeys.tasks(organizationId)]),
    // Linked task titles and message excerpts can be shared across both views.
    queryKeys.messagePages(organizationId),
    queryKeys.related(organizationId),
    queryKeys.recordLabels(organizationId),
  ];
  const matches = ({ queryKey }: { queryKey: readonly unknown[] }) =>
    prefixes.some((prefix) => partialMatchKey(queryKey, prefix));
  await client.cancelQueries({ predicate: matches });
  await workspaceCacheBridge()?.clear({ organizationId, domain });
  messageContextChanged(client);
  await recheckPrivate(client, matches, { throwOnError: true });
}
