import type { AgentStatusView } from "@substrate/contracts/agent-work";
import {
  agentHeaderStatus,
  type AgentHeaderStatus,
} from "@substrate/contracts/agent-work/presentation/status";
import { agentDirectMessage, conversationName } from "@substrate/contracts/messaging/conversations";

import { View } from "react-native";

import { toneText, WorkIndicator } from "../work-ui";
import { AgentAvatarView } from "@/components/agents/agent-avatar";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import type { Conversation } from "@/features/messaging/types";
import { cn } from "@/lib/utils";
import { CircleAlert, MonitorOff } from "lucide-react-native";

function HeaderStatusIcon({ status }: { status: AgentHeaderStatus }) {
  if (status.mood) return null;
  if (status.tone === "attention")
    return <Icon as={CircleAlert} className="size-3.5 text-warning" />;
  return <Icon as={MonitorOff} className="size-3.5 text-muted-foreground" />;
}

/**
 * An agent's face with its mood, its name, and what it does now: "Working in <conversation>",
 * "Needs you", "No desktop runs this agent" or "<desktop> is offline".
 */
export function AgentHeader({
  agentId,
  name,
  avatar,
  status,
  conversations,
  onConversation,
}: {
  agentId: string;
  name: string;
  avatar: string | null;
  status?: AgentStatusView;
  conversations: readonly Conversation[];
  onConversation: (conversationId: string) => void;
}) {
  const header =
    status && agentHeaderStatus(status, agentDirectMessage(conversations, agentId)?.id);
  const place = conversations.find((item) => item.id === header?.elsewhereConversationId);
  return (
    <View className="flex-row items-center gap-3 px-4 pb-3 pt-1">
      <View className="relative size-9">
        <AgentAvatarView
          avatar={avatar}
          size="lg"
          mood={header?.mood ?? undefined}
          ambient="lively"
          interactive
          label={name}
        />
        {header ? <WorkIndicator tone={header.tone} /> : null}
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-lg font-semibold" numberOfLines={1} accessibilityRole="header">
          {name}
        </Text>
        {header ? (
          <View className="flex-row flex-wrap items-center gap-1.5">
            <HeaderStatusIcon status={header} />
            <Text className={cn("text-xs text-muted-foreground", toneText[header.tone])}>
              {header.label}
            </Text>
            {place ? (
              <Pressable
                role="link"
                pressScale={false}
                hitSlop={6}
                onPress={() => onConversation(place.id)}
                className="min-w-0 shrink flex-row gap-1"
              >
                <Text className="text-xs text-muted-foreground">in</Text>
                <Text className="shrink text-xs font-medium text-foreground" numberOfLines={1}>
                  {conversationName(place)}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}
