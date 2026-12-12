import {
  useIsMutating,
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import { invalidateSentMessage, updateSentMessageHistory, type SentMessage } from "../mutations";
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
      replyToMessageId,
      requestId,
    }: {
      body: string;
      attachmentFileIds: string[];
      replyToMessageId?: string;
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
          replyToMessageId,
        },
      });
    },
    onSuccess: (sent: SentMessage, { body }: { body: string }) => {
      onSent?.();
      void Promise.all([
        Promise.resolve().then(() =>
          updateSentMessageHistory(client, { organizationId, conversationId, threadId }, sent),
        ),
        Promise.resolve().then(() =>
          invalidateSentMessage(client, organizationId, conversationId, body, threadId, sent.id),
        ),
      ]).catch(() => {
        toast.error("Message sent, but some content couldn’t refresh. Reload to update it.");
      });
    },
  };
}
