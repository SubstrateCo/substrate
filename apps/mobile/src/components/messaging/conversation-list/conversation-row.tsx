import { conversationName } from "@substrate/contracts/messaging/conversations";
import type { PresenceState } from "@substrate/contracts/presence";

import { View } from "react-native";

import { AgentFace } from "../shared/agent-face";
import { ConversationKindIcon } from "../shared/conversation-icon";
import { PersonAvatar } from "../shared/person-avatar";
import { Button } from "@/components/ui/button";
import { CountBadge } from "@/components/ui/count-badge";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { PresenceDot } from "@/components/ui/presence-dot";
import { Text, TextClassContext } from "@/components/ui/text";
import {
  directPartner,
  type SidebarConversation,
} from "@/features/messaging/conversations/conversation-rules";
import { cn } from "@/lib/utils";
import { Globe } from "lucide-react-native";

const badge = (count: number) => (count > 99 ? "99+" : String(count));
const unreadLabel = (count: number) => `${count} unread ${count === 1 ? "message" : "messages"}`;

/**
 * One conversation of the Messages list. A mention shows `@N`; other unread messages show a count
 * only when the person's notification level badges them, and otherwise only bold the name, as on
 * the web. A long press opens the row's menu.
 */
export function ConversationRow({
  conversation,
  viewerId,
  selected,
  filed = false,
  presence,
  onPress,
  onPressIn,
  onMenu,
}: {
  conversation: SidebarConversation;
  viewerId: string;
  selected: boolean;
  /** In one of the person's sections, a partner channel shows where it is from. */
  filed?: boolean;
  /** The partner's presence in a direct message. */
  presence?: PresenceState | "unknown";
  onPress: () => void;
  /** Starts reading the conversation as the finger lands, before the press opens it. */
  onPressIn?: () => void;
  onMenu?: () => void;
}) {
  const name = conversationName(conversation);
  const partner = directPartner(conversation, viewerId);
  const unread = conversation.unreadCount > 0;
  const { mentionCount, badgeCount } = conversation;
  let count: string | undefined;
  if (mentionCount)
    count = `${mentionCount} ${mentionCount === 1 ? "mention" : "mentions"}, ${unreadLabel(conversation.unreadCount)}`;
  else if (badgeCount) count = unreadLabel(badgeCount);
  let leading = <ConversationKindIcon conversation={conversation} />;
  if (partner?.type === "agent")
    leading = <AgentFace name={partner.name} code={partner.avatar} size="sm" />;
  else if (partner) leading = <PersonAvatar name={partner.name} image={partner.image} size="sm" />;
  return (
    <Button
      variant="ghost"
      accessibilityRole="button"
      accessibilityLabel={[name, count].filter(Boolean).join(", ")}
      accessibilityState={{ selected }}
      accessibilityActions={onMenu ? [{ name: "menu", label: `More options for ${name}` }] : []}
      onAccessibilityAction={(event) => event.nativeEvent.actionName === "menu" && onMenu?.()}
      onPress={onPress}
      onPressIn={onPressIn}
      onLongPress={
        onMenu
          ? () => {
              haptic("longPress");
              onMenu();
            }
          : undefined
      }
      delayLongPress={450}
      testID={`conversation-${conversation.id}`}
      className={cn(
        "min-h-12 flex-row items-center justify-start gap-3 rounded-md px-3 py-0",
        selected && "bg-accent",
      )}
    >
      <View className="w-6 items-center">
        {leading}
        {presence ? <PresenceDot state={presence} compact /> : null}
      </View>
      <Text
        numberOfLines={1}
        className={cn(
          "shrink text-[15px]",
          unread ? "font-semibold text-foreground" : "text-muted-foreground",
          selected && "text-foreground",
        )}
      >
        {name}
      </Text>
      {conversation.partner && (conversation.kind !== "channel" || filed) ? (
        <Icon
          as={Globe}
          className="size-3.5 text-muted-foreground"
          accessibilityLabel="Includes people from another organization"
        />
      ) : null}
      <View className="flex-1" />
      {/* The pressed row tints its text; a badge keeps its own colours. */}
      <TextClassContext.Provider value={undefined}>
        {mentionCount > 0 ? (
          <CountBadge
            label={`@${badge(mentionCount)}`}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
        ) : null}
        {mentionCount === 0 && badgeCount > 0 ? (
          <CountBadge
            label={badge(badgeCount)}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
        ) : null}
      </TextClassContext.Provider>
    </Button>
  );
}
