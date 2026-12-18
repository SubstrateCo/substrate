import { useMutation, useQueryClient } from "@tanstack/react-query";

import { testMessageCopy } from "@/lib/external-assistants/connection-copy";
import { useDirectMessage } from "@/queries/messaging/conversations/conversations";
import { sendMessageMutationOptions } from "@/queries/messaging/messages/messages";

/**
 * Sends the setup checklist's test message: opens or creates the owner's direct conversation with
 * the assistant, then sends a fixed message there as the owner, through the composer's send path.
 * It is a real message, so it makes a real inbox item and a wake.
 */
export function useSendTestMessage(organizationId: string) {
  const client = useQueryClient();
  const direct = useDirectMessage(organizationId);
  return useMutation({
    mutationFn: async (assistantId: string) => {
      const conversation = await direct.mutateAsync({ agentIds: [assistantId] });
      const send = sendMessageMutationOptions(client, organizationId, conversation.id);
      const body = testMessageCopy.body;
      const sent = await send.mutationFn({
        body,
        attachmentFileIds: [],
        requestId: crypto.randomUUID(),
      });
      send.onSuccess(sent, { body });
      return { conversationId: conversation.id };
    },
  });
}
