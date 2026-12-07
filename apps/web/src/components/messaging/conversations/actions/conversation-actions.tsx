import type { ReactNode } from "react";

import { ConversationActionsMenu } from "./conversation-actions-menu";
import { useConversationActions } from "./use-conversation-actions";
import type { Conversation } from "@/lib/messaging/conversations";

export function ConversationActions({
  conversation,
  onRemoved,
  leading,
}: {
  conversation: Conversation;
  onRemoved: () => Promise<void> | void;
  leading?: ReactNode;
}) {
  const { items, dialogs } = useConversationActions(conversation, onRemoved);
  return (
    <>
      <ConversationActionsMenu {...items} leading={leading} />
      {dialogs}
    </>
  );
}
