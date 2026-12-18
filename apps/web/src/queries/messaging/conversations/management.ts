import { useMutation, useQueryClient } from "@tanstack/react-query";

import { firstLoadsInFlight } from "../../targets";
import {
  forgetRemovedConversation,
  invalidateConversationLists,
  invalidateRemovedConversation,
} from "../mutations";
import {
  deleteConversation,
  setChannelArchived,
  joinConversation,
  leaveConversation,
  transferOwnership,
} from "@/api/messaging/requests";
import { queryKeys } from "@/queries/keys";

export function useConversationManagement(
  organizationId: string,
  onRemoved?: (conversationId: string) => Promise<void> | void,
  options?: { joinErrorMessage?: string },
) {
  const client = useQueryClient();
  const removed = async (conversationId: string) => {
    forgetRemovedConversation(client, organizationId, conversationId);
    const settled = firstLoadsInFlight(client);
    await onRemoved?.(conversationId);
    await invalidateRemovedConversation(client, organizationId, conversationId, settled);
  };
  const refreshLists = () => invalidateConversationLists(client, organizationId);
  return {
    archive: useMutation({
      mutationFn: (input: { conversationId: string; archived: boolean }) =>
        setChannelArchived({ data: { organizationId, ...input } }),
      onSuccess: async () => {
        await Promise.all([
          refreshLists(),
          client.invalidateQueries({ queryKey: queryKeys.managedResources(organizationId) }),
        ]);
      },
    }),
    remove: useMutation({
      mutationFn: (conversationId: string) =>
        deleteConversation({ data: { organizationId, conversationId } }),
      onSuccess: (_, conversationId) => removed(conversationId),
    }),
    leave: useMutation({
      mutationFn: (input: { conversationId: string; newOwnerUserId?: string }) =>
        leaveConversation({ data: { organizationId, ...input } }),
      onSuccess: (_, input) => removed(input.conversationId),
    }),
    transfer: useMutation({
      mutationFn: (input: { conversationId: string; userId: string }) =>
        transferOwnership({ data: { organizationId, ...input } }),
      onSuccess: refreshLists,
    }),
    join: useMutation({
      meta: options?.joinErrorMessage ? { errorMessage: options.joinErrorMessage } : undefined,
      mutationFn: (conversationId: string) =>
        joinConversation({ data: { organizationId, conversationId } }),
      onSuccess: refreshLists,
    }),
  };
}
