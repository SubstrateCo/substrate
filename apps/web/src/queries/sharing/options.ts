import { queryOptions } from "@tanstack/react-query";

import { recentShareChannels } from "@/api/messaging/requests";
import { shareDrafts } from "@/lib/sharing/browser-store";
import { queryKeys } from "@/queries/keys";

export const recentShareChannelsQueryOptions = (userId: string) =>
  queryOptions({
    queryKey: queryKeys.recentShareChannels(userId),
    queryFn: ({ signal }) => recentShareChannels(signal),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });

export const incomingShareQueryOptions = (userId: string, draftId: string) =>
  queryOptions({
    queryKey: queryKeys.incomingShare(userId, draftId),
    queryFn: () => shareDrafts.claim(draftId, userId),
    retry: false,
    gcTime: 0,
  });
