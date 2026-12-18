import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { useInvalidatingMutation } from "../invalidation";
import { queryKeys } from "../keys";
import { invalidateTargets } from "../targets";
import { invalidateMessageWork } from "./mutations";
import { attachWork, followRecord, openRecordDiscussion } from "@/api/context/links";

/** Opens a record's own discussion, creating it on first use. */
export function useRecordDiscussion(organizationId: string) {
  return useInvalidatingMutation(
    (entityId: string) => openRecordDiscussion({ data: { organizationId, entityId } }),
    (client, _result, entityId) => invalidateRecordDiscussion(client, organizationId, entityId),
    { errorMessage: "Couldn’t open this discussion. Try again." },
  );
}

/** Follows or unfollows a record's discussion, which opens on first use. */
export function useFollowRecord(organizationId: string, entityId: string) {
  const client = useQueryClient();
  return useMutation({
    meta: { errorMessage: "Couldn’t change following. Try again." },
    mutationFn: (following: boolean) =>
      followRecord({ data: { organizationId, entityId, following } }),
    onSuccess: (state) => {
      client.setQueryData(queryKeys.recordFollowing(organizationId, entityId), state);
      return invalidateRecordDiscussion(client, organizationId, entityId);
    },
  });
}

export function invalidateRecordDiscussion(
  client: QueryClient,
  organizationId: string,
  entityId: string,
) {
  return invalidateTargets(client, [
    { queryKey: queryKeys.conversations(organizationId) },
    { queryKey: queryKeys.recordDiscussion(organizationId, entityId) },
    { queryKey: queryKeys.projectDetails(organizationId) },
  ]);
}

export function useAttachMessageWork<T extends { id: string; location: string | null }>(
  organizationId: string,
  messageId: string,
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (items: T[]) => {
      const settled = await Promise.allSettled(
        items.map((item) => attachWork({ data: { organizationId, messageId, entityId: item.id } })),
      );
      const failures: { item: T; error: Error }[] = [];
      const refreshes: Promise<unknown>[] = [];
      items.forEach((item, index) => {
        const result = settled[index]!;
        if (result.status === "fulfilled")
          refreshes.push(
            invalidateMessageWork(client, organizationId, messageId, item.id, item.location),
          );
        else
          failures.push({
            item,
            error:
              result.reason instanceof Error ? result.reason : new Error(String(result.reason)),
          });
      });
      await Promise.all(refreshes);
      return failures;
    },
  });
}
