import { ConversationActionsMenu } from "./conversation-actions-menu";
import { useConversationActions } from "./use-conversation-actions";
import type { Conversation } from "@/lib/messaging/conversations";

export function ConversationActions({
  conversation,
  onRemoved,
}: {
  conversation: Conversation;
  onRemoved: () => Promise<void> | void;
}) {
  const { items, dialogs } = useConversationActions(conversation, onRemoved);
  return (
    <>
      <ConversationActionsMenu {...items} />
      {dialogs}
    </>
  );
}
