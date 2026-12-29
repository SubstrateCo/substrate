import { readResult } from "@substrate/contracts/http-result";

import { queryOptions, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";
import { disablePush, enablePush, readPushState } from "@/lib/push/browser";
import { queryKeys } from "@/queries/keys";
import { invalidateTargets } from "@/queries/targets";

export const pushStateOptions = (userId: string) =>
  queryOptions({
    queryKey: queryKeys.pushState(userId),
    queryFn: async ({ signal }) => {
      const { publicKey } = await readResult(
        api.notifications.push.config.$get({}, { init: { signal } }),
      );
      return { publicKey, state: await readPushState(userId, publicKey) };
    },
  });

export function useSetPush(userId: string, options: { errorMessage: string }) {
  const client = useQueryClient();
  return useMutation({
    gcTime: 0,
    retry: false,
    networkMode: "always",
    meta: options,
    mutationFn: ({ enabled, publicKey }: { enabled: boolean; publicKey: string }) =>
      enabled ? enablePush(userId, publicKey) : disablePush(),
    onSettled: () => invalidatePushState(client, userId),
  });
}

export function invalidatePushState(client: QueryClient, userId: string) {
  return invalidateTargets(client, [{ queryKey: queryKeys.pushState(userId) }]);
}
