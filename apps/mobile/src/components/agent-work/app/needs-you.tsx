import {
  attentionAgent,
  attentionAgentFilter,
  type AttentionEntry,
  type AttentionGroup,
} from "@substrate/contracts/agent-work/presentation/attention/inbox";
import { hiddenConversation } from "@substrate/contracts/agent-work/presentation/hidden-records";
import { conversationName } from "@substrate/contracts/messaging/conversations";

import { useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";

import { useAgentWorkEnv } from "../env";
import { usePullRefresh } from "../pull-refresh";
import { WorkList, type WorkListGroup } from "../work-list";
import { AttentionAgentAvatar } from "../work-ui";
import { FirstAgent } from "./first-agent";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import type { WorkLink } from "@/features/agent-work/links";
import { useNeedsYou } from "@/features/agent-work/use-needs-you";
import { useNow } from "@/features/agent-work/use-now";
import { useAgentCatalog } from "@/features/agents/queries";
import { useConversations } from "@/features/messaging/queries/conversations/use-conversations";
import { PickerSheet } from "@/features/records/ui/sheet";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { CheckCheck, ChevronDown, Hand, MessageCircle, RotateCcw } from "lucide-react-native";

export const statusLabels: Record<AttentionGroup, string> = {
  Questions: "Answer needed",
  Approvals: "Approval needed",
  Recovery: "Decision needed",
};

export const detailLabels: Record<AttentionGroup, string> = {
  Questions: "Needs your answer",
  Approvals: "Needs your approval",
  Recovery: "Needs a decision",
};

/** Where an entry comes from, as a label and a link the owner may open. */
export type EntrySource = { label: string; link?: WorkLink };

export function useEntrySource(organizationId: string) {
  const conversations = useConversations(organizationId);
  return (entry: AttentionEntry): EntrySource => {
    if (entry.kind === "agent") return { label: "Open this agent's work" };
    if (entry.kind === "request") {
      const place = entry.request.place;
      if (place.access === "hidden") return { label: hiddenConversation };
      if (place.access === "none") return { label: "Not from a message" };
      return {
        label: place.conversationName,
        link: {
          kind: "conversation",
          conversationId: place.conversationId,
          messageId: place.anchorMessageId ?? undefined,
        },
      };
    }
    const place = entry.kind === "turn" ? entry.turn.place : entry.item.place;
    const conversation = conversations.data?.find((item) => item.id === place?.conversationId);
    if (!place || !conversation) return { label: hiddenConversation };
    return {
      label: conversationName(conversation),
      link: { kind: "conversation", conversationId: place.conversationId },
    };
  };
}

/**
 * The Needs you inbox: questions, approvals and recovery decisions, oldest first, with an agent
 * filter when more than one agent waits. Each entry opens its decision.
 */
export function NeedsYou({
  agentFilter,
  onAgentFilter,
  onSelect,
  onCreate,
}: {
  agentFilter?: string;
  onAgentFilter: (agentId: string | undefined) => void;
  onSelect: (attentionId: string) => void;
  onCreate: () => void;
}) {
  const { scope } = useAgentWorkEnv();
  const catalog = useAgentCatalog(scope);
  const { needsYou, statuses, entries } = useNeedsYou(scope);
  const source = useEntrySource(scope.organizationId);
  const [choosing, setChoosing] = useState(false);
  const now = useNow(true, 60_000);
  const refresh = usePullRefresh(() => Promise.all([needsYou.refetch(), statuses.refetch()]));
  const avatars = catalog.data?.agents ?? [];
  const { agents, filter, filtered } = attentionAgentFilter(entries, agentFilter);
  if (catalog.isSuccess && !avatars.length)
    return (
      <ScrollView>
        <FirstAgent onCreate={onCreate} />
      </ScrollView>
    );
  const groups: WorkListGroup[] = [
    { label: "Questions", accessibilityLabel: "Questions", icon: MessageCircle, rows: [] },
    { label: "Approvals", accessibilityLabel: "Approvals", icon: Hand, rows: [] },
    { label: "Recovery", accessibilityLabel: "Recovery", icon: RotateCcw, rows: [] },
  ];
  for (const entry of filtered) {
    const agent = attentionAgent(entry);
    const place = source(entry).label;
    groups
      .find((group) => group.label === entry.group)!
      .rows.push({
        id: entry.id,
        subject: entry.subject,
        context: place === agent.name ? "" : place,
        media: (
          <AttentionAgentAvatar
            avatar={avatars.find((item) => item.id === agent.id)?.avatar ?? null}
            name={agent.name}
          />
        ),
        createdAt: entry.createdAt,
        status: { tone: "attention", label: statusLabels[entry.group] },
      });
  }
  const count = filtered.length;
  let body: ReactNode;
  if (needsYou.isPending) body = <LoadingRows rows={4} label="Loading work" />;
  else if (needsYou.error)
    body = (
      <ErrorState error={needsYou.error} noun="work" onRetry={() => void needsYou.refetch()} />
    );
  else if (!count)
    body = (
      <EmptyState
        icon={CheckCheck}
        title={filter === "all" ? "Nothing needs you" : "Nothing needs you from this agent"}
        description="Pending questions, approvals, and recovery decisions appear here. Finished work stays in each agent's Work history."
      />
    );
  else body = <WorkList groups={groups} now={now} onSelect={onSelect} />;
  return (
    <View className="flex-1">
      <View className="min-h-11 flex-row flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
        <Text className="text-xs text-muted-foreground">
          {count} pending {count === 1 ? "decision" : "decisions"} · Oldest first
        </Text>
        {agents.length > 1 ? (
          <Button
            variant="outline"
            size="sm"
            className="min-h-9 max-w-56"
            accessibilityLabel="Filter by agent"
            onPress={() => setChoosing(true)}
          >
            <Text numberOfLines={1}>
              {agents.find((agent) => agent.id === filter)?.name ?? "All agents"}
            </Text>
            <Icon as={ChevronDown} className="size-4 text-muted-foreground" />
          </Button>
        ) : null}
      </View>
      <ScrollView refreshControl={refresh} contentContainerClassName="px-1 py-4 pb-10">
        {body}
      </ScrollView>
      {choosing ? (
        <PickerSheet
          title="Filter by agent"
          value={filter}
          choices={[
            { value: "all", label: "All agents" },
            ...agents.map((agent) => ({ value: agent.id, label: agent.name })),
          ]}
          onSelect={(id) => onAgentFilter(id === "all" ? undefined : id)}
          onClose={() => setChoosing(false)}
        />
      ) : null}
    </View>
  );
}
