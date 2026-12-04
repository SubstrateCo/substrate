import {
  useIsMutating,
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import { invalidateSentMessage, updateSentMessageHistory } from "../mutations";
import { messagesQueryOptions } from "../options";
import { sendMessage } from "@/api/messaging/requests";
import { queryKeys } from "@/queries/keys";
import { toast } from "sonner";

const sendMessageKey = (organizationId: string, conversationId: string, threadId?: string) => [
  ...queryKeys.messages(organizationId, conversationId, threadId),
  "send",
];

export function useSendingMessage(
  organizationId: string,
  conversationId: string,
  threadId?: string,
) {
  return (
    useIsMutating({
      mutationKey: sendMessageKey(organizationId, conversationId, threadId),
      exact: true,
    }) > 0
  );
}

export function useInvalidateLatestMessages(
  organizationId: string,
  conversationId: string,
  threadId?: string,
) {
  const client = useQueryClient();
  return () =>
    client.invalidateQueries({
      queryKey: messagesQueryOptions(organizationId, conversationId, threadId).queryKey,
      exact: true,
      refetchType: "none",
    });
}

export function useSendMessage(
  organizationId: string,
  conversationId: string,
  threadId?: string,
  onSent?: () => void,
) {
  const client = useQueryClient();
  return useMutation(
    sendMessageMutationOptions(client, organizationId, conversationId, threadId, onSent),
  );
}

export function sendMessageMutationOptions(
  client: QueryClient,
  organizationId: string,
  conversationId: string,
  threadId?: string,
  onSent?: () => void,
) {
  return {
    mutationKey: sendMessageKey(organizationId, conversationId, threadId),
    mutationFn: async ({
      body,
      attachmentFileIds,
      requestId,
    }: {
      body: string;
      attachmentFileIds: string[];
      requestId: string;
    }) => {
      return sendMessage({
        data: {
          organizationId,
          conversationId,
          threadId,
          body,
          requestId,
          attachmentFileIds,
        },
      });
    },
    onSuccess: (sent: { id: string }, { body }: { body: string }) => {
      onSent?.();
      // Delivery is confirmed. Refresh failures must not keep the sent draft or offer a resend.
      void Promise.all([
        Promise.resolve().then(() =>
          updateSentMessageHistory(client, { organizationId, conversationId, threadId }, sent.id),
        ),
        Promise.resolve().then(() =>
          invalidateSentMessage(client, organizationId, conversationId, body, threadId),
        ),
      ]).catch(() => {
        toast.error("Message sent, but some content couldn’t refresh. Reload to update it.");
      });
    },
  };
}
