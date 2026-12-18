import { queryOptions, type QueryClient } from "@tanstack/react-query";

import { getPushConfig } from "@/api/notifications/push";
import { disablePush, enablePush, readPushState } from "@/lib/push/browser";
import { useSettlingMutation } from "@/queries/invalidation";
import { queryKeys } from "@/queries/keys";
import { invalidateTargets } from "@/queries/targets";

export const pushStateOptions = (userId: string) =>
  queryOptions({
    queryKey: queryKeys.pushState(userId),
    queryFn: async ({ signal }) => {
      const { publicKey } = await getPushConfig(signal);
      return { publicKey, state: await readPushState(userId, publicKey) };
    },
  });

export function useSetPush(userId: string, options?: { errorMessage?: string }) {
  return useSettlingMutation(
    ({ enabled, publicKey }: { enabled: boolean; publicKey: string }) =>
      enabled ? enablePush(userId, publicKey) : disablePush(),
    (client) => invalidatePushState(client, userId),
    options,
  );
}

export function invalidatePushState(client: QueryClient, userId: string) {
  return invalidateTargets(client, [{ queryKey: queryKeys.pushState(userId) }]);
}
