import { Icon } from "@/components/ui/icon";
import { recordIcons } from "@/features/messaging/references/record-icons";
import type { Conversation } from "@/features/messaging/types";
import { cn } from "@/lib/utils";
import { Bot, Hash, LockKeyhole, MessageCircle, Users } from "lucide-react-native";

type IconConversation = Pick<Conversation, "kind" | "private" | "subject">;

function conversationIcon(conversation: IconConversation) {
  if (conversation.subject) return recordIcons[conversation.subject.entityType];
  if (conversation.kind === "agent_dm") return Bot;
  if (conversation.kind === "channel") return conversation.private ? LockKeyhole : Hash;
  return conversation.kind === "group" ? Users : MessageCircle;
}

export function ConversationKindIcon({
  conversation,
  className,
}: {
  conversation: IconConversation;
  className?: string;
}) {
  return (
    <Icon
      as={conversationIcon(conversation)}
      className={cn("size-4 text-muted-foreground", className)}
    />
  );
}
