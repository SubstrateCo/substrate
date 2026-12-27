import { useQuery } from "@tanstack/react-query";
import { Navigate } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { messageLink } from "@/lib/navigation/record-links";
import { messageLocationOptions } from "@/queries/context/links";
import { useConversationTarget } from "@/queries/messaging/use-conversation-target";

export function ConversationTarget({
  organizationId,
  conversationId,
  messageId,
  messageView,
  redirectMoved,
  children,
}: {
  organizationId: string;
  conversationId: string;
  messageId?: string;
  messageView?: "auto";
  redirectMoved: boolean;
  children: (target: ReturnType<typeof useConversationTarget>) => ReactNode;
}) {
  const target = useConversationTarget(organizationId, conversationId, messageId);
  const location = useQuery(
    messageLocationOptions(organizationId, redirectMoved && target.error ? messageId : undefined),
  );
  const relocatedConversationId =
    redirectMoved &&
    target.error &&
    location.isSuccess &&
    !location.isFetching &&
    location.data.conversationId !== conversationId
      ? location.data.conversationId
      : undefined;
  if (relocatedConversationId && messageId)
    return (
      <Navigate
        {...messageLink(organizationId, relocatedConversationId, messageId, undefined, messageView)}
        replace
      />
    );
  return children(target);
}
