import { conversationName } from "@substrate/contracts/messaging/conversations";
import { recordTypes } from "@substrate/contracts/records";

import { View } from "react-native";

import { AgentFace } from "../shared/agent-face";
import { ConversationKindIcon } from "../shared/conversation-icon";
import { PersonAvatar } from "../shared/person-avatar";
import { canCall, MeetingAction } from "@/components/meetings/conversation/meeting-action";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { Icon } from "@/components/ui/icon";
import { PresenceDot } from "@/components/ui/presence-dot";
import { Text } from "@/components/ui/text";
import { directPartner } from "@/features/messaging/conversations/conversation-rules";
import { countLabel } from "@/features/messaging/format";
import type { Conversation } from "@/features/messaging/types";
import { usePresence } from "@/features/presence/use-presence";
import { useWorkspace } from "@/features/workspace/context";
import { cn } from "@/lib/utils";
import { ArrowLeft, Bot, Info, Link2 } from "lucide-react-native";

export function ConversationHeader({
  conversation,
  viewerId,
  onDetails,
  onOpenSubject,
  onLinks,
  onAgents,
  onBack,
}: {
  conversation: Conversation;
  viewerId: string;
  onDetails?: () => void;
  /** Opens the record a discussion belongs to. */
  onOpenSubject?: () => void;
  /** Opens the links shared in the conversation. */
  onLinks?: () => void;
  /** In a record's discussion: its agents, and adding the person's own. */
  onAgents?: () => void;
  /** Returns to the conversation list. */
  onBack?: () => void;
}) {
  const { organizationId } = useWorkspace();
  const partner = directPartner(conversation, viewerId);
  // A direct message shows whether the other person is around, as the web header does.
  const presence = usePresence(
    conversation.kind === "dm" && partner?.type === "human" ? [partner.actorId] : [],
  );
  const partners = conversation.organizations.filter((org) => !org.own).map((org) => org.name);
  const subject = conversation.subject;
  let subtitle = subject
    ? `${recordTypes[subject.entityType].label} discussion`
    : [
        conversation.kind !== "dm"
          ? countLabel(conversation.memberCount, "member", "members")
          : undefined,
        partners.length ? `With ${partners.join(", ")}` : undefined,
      ]
        .filter(Boolean)
        .join(" · ");
  if (conversation.kind === "agent_dm") subtitle = "Agent DM";
  const name = conversationName(conversation);
  const press = subject ? onOpenSubject : onDetails;
  let leading = <ConversationKindIcon conversation={conversation} />;
  if (partner?.type === "agent")
    leading = <AgentFace name={partner.name} code={partner.avatar} size="sm" ambient="subtle" />;
  else if (partner)
    leading = (
      <View>
        <PersonAvatar name={partner.name} image={partner.image} size="sm" />
        {conversation.kind === "dm" ? (
          <PresenceDot state={presence[partner.actorId] ?? "unknown"} compact />
        ) : null}
      </View>
    );
  const header = (
    <Button
      variant="ghost"
      accessibilityRole={press ? "button" : "header"}
      accessibilityLabel={
        press
          ? `${name}, ${subject ? `open ${recordTypes[subject.entityType].label.toLowerCase()}` : "conversation details"}`
          : name
      }
      disabled={!press}
      onPress={press}
      className={cn(
        "min-h-12 flex-row items-center justify-start gap-3 rounded-none py-1 active:bg-accent",
        onBack ? "pl-1 pr-4" : "border-b border-border px-4",
      )}
      testID="conversation-header"
    >
      {leading}
      <View className="min-w-0 flex-1">
        <Heading variant="title" numberOfLines={1}>
          {name}
        </Heading>
        {subtitle ? (
          <Text className="text-xs text-muted-foreground" numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {press && !subject ? <Icon as={Info} className="size-4 text-muted-foreground" /> : null}
    </Button>
  );
  const agents = onAgents ? (
    <Button variant="ghost" size="icon" onPress={onAgents} accessibilityLabel="Agents">
      <Icon as={Bot} className="size-5 text-foreground" />
    </Button>
  ) : null;
  const links = onLinks ? (
    <Button variant="ghost" size="icon" onPress={onLinks} accessibilityLabel="Shared links">
      <Icon as={Link2} className="size-5 text-foreground" />
    </Button>
  ) : null;
  if (!onBack) return header;
  return (
    <View className="flex-row items-center border-b border-border">
      <Button variant="ghost" size="icon" onPress={onBack} accessibilityLabel="Back to chats">
        <Icon as={ArrowLeft} className="size-5 text-foreground" />
      </Button>
      <View className="min-w-0 flex-1">{header}</View>
      {canCall(conversation) ? (
        <MeetingAction organizationId={organizationId} conversation={conversation} />
      ) : null}
      {agents}
      {links}
    </View>
  );
}
