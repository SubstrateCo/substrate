import type { WorkLink } from "./links";
import { useWorkspaceNavigation } from "@/features/workspace/use-workspace-navigation";

/** Opens a link from agent work: a conversation or message, or a record on this tab. */
export function useOpenWorkLink() {
  const navigation = useWorkspaceNavigation();
  return (link: WorkLink) =>
    link.kind === "conversation"
      ? navigation.openConversation(link.conversationId, link.messageId)
      : navigation.openRecord(link.target);
}
