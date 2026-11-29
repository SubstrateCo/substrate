import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";

import { getPushConfig } from "@/api/notifications/push";
import { disablePush, enablePush, readPushState } from "@/lib/push/browser";
import { queryKeys } from "@/queries/keys";

export const pushStateOptions = (userId: string) =>
  queryOptions({
    queryKey: queryKeys.pushState(userId),
    queryFn: async ({ signal }) => {
      const { publicKey } = await getPushConfig(signal);
      return { publicKey, state: await readPushState(userId, publicKey) };
    },
  });

export function useSetPush(userId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ enabled, publicKey }: { enabled: boolean; publicKey: string }) =>
      enabled ? enablePush(userId, publicKey) : disablePush(),
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.pushState(userId) }),
  });
}
