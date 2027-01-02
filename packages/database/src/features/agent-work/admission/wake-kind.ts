import { sessionKeys } from "@substrate/contracts/agent-work";
import { isDirectConversation, type ConversationKind } from "@substrate/contracts/messaging/input";

export function wakeSessionKey(
  conversationKind: ConversationKind,
  message: { id: string; conversationId: string; threadId: string | null },
) {
  const root = message.threadId ?? message.id;
  return isDirectConversation(conversationKind) ? sessionKeys.dm(root) : sessionKeys.thread(root);
}
