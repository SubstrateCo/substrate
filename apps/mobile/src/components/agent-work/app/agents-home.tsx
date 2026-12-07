import type { AgentStatusView } from "@substrate/contracts/agent-work";
import { needsYouCount } from "@substrate/contracts/agent-work/needs-you";
import {
  agentHeaderStatus,
  agentStatus,
} from "@substrate/contracts/agent-work/presentation/status";

import type { ReactNode } from "react";
import { ScrollView, View } from "react-native";

import { usePullRefresh } from "../pull-refresh";
import { WorkIndicator } from "../work-ui";
import { FirstAgent } from "./first-agent";
import { AgentAvatarView } from "@/components/agents/agent-avatar";
import { MotionRow } from "@/components/motion";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { useNeedsYou } from "@/features/agent-work/use-needs-you";
import type { AgentConfig } from "@/features/agents/api";
import { useAgentCatalog } from "@/features/agents/queries";
import { ErrorState, LoadingRows } from "@/features/records/ui/states";
import type { QueryScope } from "@/queries/keys";
import { ChevronRight, Hand, Repeat, type LucideIcon } from "lucide-react-native";

function NavRow({
  icon,
  label,
  accessibilityLabel = label,
  trailing,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  accessibilityLabel?: string;
  trailing?: ReactNode;
  onPress: () => void;
}) {
  return (
    <Pressable
      role="button"
      pressScale={false}
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      className="min-h-12 flex-row items-center gap-3 px-4 active:bg-row-hover"
    >
      <Icon as={icon} className="size-5 text-muted-foreground" />
      <Text className="flex-1 text-[15px]" numberOfLines={1}>
        {label}
      </Text>
      {trailing}
      <Icon as={ChevronRight} className="size-4 text-muted-foreground" />
    </Pressable>
  );
}

function AgentRow({
  agent,
  status,
  onPress,
}: {
  agent: AgentConfig;
  status?: AgentStatusView;
  onPress: () => void;
}) {
  const line = status && agentStatus(status);
  const header = status && agentHeaderStatus(status, undefined);
  const subtitle = !agent.enabled ? "Disabled" : line?.label;
  return (
    <Pressable
      role="button"
      pressScale={false}
      accessibilityLabel={subtitle ? `${agent.name}, ${subtitle}` : agent.name}
      onPress={onPress}
      className="min-h-14 flex-row items-center gap-3 px-4 py-2 active:bg-row-hover"
    >
      <View className="relative size-8">
        <AgentAvatarView avatar={agent.avatar} size="md" mood={header?.mood ?? undefined} />
        {line ? <WorkIndicator tone={line.tone} label={line.label} /> : null}
      </View>
      <View className="min-w-0 flex-1">
        <Text className="text-[15px] font-medium" numberOfLines={1}>
          {agent.name}
        </Text>
        {subtitle ? (
          <Text className="text-xs text-muted-foreground" numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      <Icon as={ChevronRight} className="size-4 text-muted-foreground" />
    </Pressable>
  );
}

/**
 * The Agents app's start: Needs you with its count, the owner's agents with their status, and
 * Routines. Without agents it explains how to create one.
 */
export function AgentsHome({
  scope,
  onNeedsYou,
  onAgent,
  onRoutines,
  onCreate,
}: {
  scope: QueryScope;
  onNeedsYou: () => void;
  onAgent: (agentId: string) => void;
  onRoutines: () => void;
  onCreate: () => void;
}) {
  const catalog = useAgentCatalog(scope);
  const { needsYou, statuses, agents: needing } = useNeedsYou(scope);
  const agents = catalog.data?.agents ?? [];
  const pending = needsYouCount(needsYou.data, needing);
  const refresh = usePullRefresh(() =>
    Promise.all([catalog.refetch(), statuses.refetch(), needsYou.refetch()]),
  );
  const status = (id: string) => statuses.data?.find((entry) => entry.userAgentId === id);
  if (catalog.isSuccess && !agents.length)
    return (
      <ScrollView refreshControl={refresh} contentContainerClassName="pb-10">
        <FirstAgent onCreate={onCreate} />
      </ScrollView>
    );
  let list: ReactNode;
  if (catalog.isPending) list = <LoadingRows rows={3} label="Loading agents" />;
  else if (catalog.error)
    list = (
      <ErrorState
        compact
        error={catalog.error}
        noun="agents"
        onRetry={() => void catalog.refetch()}
      />
    );
  else
    list = agents.map((agent) => (
      <MotionRow key={agent.id}>
        <AgentRow agent={agent} status={status(agent.id)} onPress={() => onAgent(agent.id)} />
      </MotionRow>
    ));
  return (
    <ScrollView refreshControl={refresh} contentContainerClassName="pb-10">
      <View className="py-1">
        <NavRow
          icon={Hand}
          label="Needs you"
          accessibilityLabel={pending > 0 ? `Needs you, ${pending}` : "Needs you"}
          onPress={onNeedsYou}
          trailing={
            pending > 0 ? (
              <View className="rounded-full bg-warning/10 px-1.5">
                <Text className="text-xs font-medium text-warning-text">{pending}</Text>
              </View>
            ) : null
          }
        />
      </View>
      <Text
        className="px-4 pb-1 pt-3 text-xs font-medium text-muted-foreground"
        accessibilityRole="header"
      >
        Your agents
      </Text>
      <View accessibilityLabel="Your agents">{list}</View>
      <View className="mt-2 border-t border-border py-1">
        <NavRow icon={Repeat} label="Routines" onPress={onRoutines} />
      </View>
    </ScrollView>
  );
}
