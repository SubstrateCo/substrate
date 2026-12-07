import type { AgentPresenceView } from "@substrate/contracts/agent-work";
import { presenceStatus } from "@substrate/contracts/agent-work/presentation/conversation/presence";
import type { WorkMood, WorkTone } from "@substrate/contracts/agent-work/presentation/status";

import type { ReactNode } from "react";
import { View } from "react-native";

import { toneText, WorkIndicator } from "../work-ui";
import { AgentAvatarView } from "@/components/agents/agent-avatar";
import { useArrivedLive, useEnterMotion } from "@/components/motion";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { LockKeyhole } from "lucide-react-native";
import Animated from "react-native-reanimated";

/** History: a card without a creation time never animates in. */
const epoch = new Date(0);

/** Another person's agent working on a reply: read-only, the same for every reader. */
export function PresenceReply({ presence }: { presence: AgentPresenceView }) {
  const { tone, mood, label } = presenceStatus(presence);
  return (
    <PendingReply
      shared
      name={presence.agent.name}
      avatar={presence.agent.avatar}
      mood={mood}
      tone={tone}
      status={
        <Text
          accessibilityLiveRegion="polite"
          className={cn("text-xs", toneText[tone])}
          numberOfLines={1}
        >
          {label}
        </Text>
      }
    />
  );
}

/**
 * Where an agent's reply will appear, laid out like a message row: its face with the work dot,
 * its name, "Agent", a lock when only the owner sees it, and the work status.
 */
export function PendingReply({
  name,
  avatar,
  mood,
  tone,
  status,
  line,
  shared,
  createdAt,
  children,
}: {
  name: string;
  avatar: string | null;
  mood: WorkMood | null;
  tone: WorkTone;
  status: ReactNode;
  line?: string;
  /** Every reader of the conversation sees it, so it carries no "Only visible to you" lock. */
  shared?: boolean;
  createdAt?: string;
  children?: ReactNode;
}) {
  const arriving = useArrivedLive(createdAt ?? epoch);
  const entering = useEnterMotion("fade");
  return (
    <Animated.View entering={arriving ? entering : undefined}>
      <View accessibilityLabel={`${name} reply`} className="flex-row gap-3 px-4 pb-0.5 pt-3">
        <View className="w-8">
          <View className="relative size-8">
            <AgentAvatarView avatar={avatar} size="md" mood={mood ?? undefined} />
            <WorkIndicator tone={tone} />
          </View>
        </View>
        <View className="min-w-0 flex-1">
          <View className="flex-row flex-wrap items-center gap-x-2">
            <Text className="shrink text-[15px] font-semibold" numberOfLines={1}>
              {name}
            </Text>
            <Text className="text-xs text-muted-foreground">Agent</Text>
            {!shared ? (
              <View accessible accessibilityLabel="Only visible to you">
                <Icon as={LockKeyhole} className="size-3 text-muted-foreground" />
              </View>
            ) : null}
            <View className="min-w-0 flex-1 flex-row">{status}</View>
          </View>
          {line ? <Text className="text-sm leading-6 text-muted-foreground">{line}</Text> : null}
          {children}
        </View>
      </View>
    </Animated.View>
  );
}
