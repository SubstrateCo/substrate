import { attentionAgent } from "@substrate/contracts/agent-work/presentation/attention/inbox";
import { formatRelativeTime } from "@substrate/contracts/format/date";

import type { ReactNode } from "react";
import { ScrollView, View } from "react-native";

import { AttentionEntryBody } from "../attention/attention-entry-body";
import { useAgentWorkEnv } from "../env";
import { AttentionAgentAvatar, WorkStatusTag } from "../work-ui";
import { detailLabels, useEntrySource } from "./needs-you";
import { KeyboardAvoidingView, keyboardDismissProps } from "@/components/messaging/shared/keyboard";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { useNeedsYou } from "@/features/agent-work/use-needs-you";
import { useNow } from "@/features/agent-work/use-now";
import { useAgentCatalog } from "@/features/agents/queries";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { ArrowUpRight, CheckCheck } from "lucide-react-native";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="gap-2">
      <Text className="text-xs font-medium text-muted-foreground" accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

/** The agent a decision belongs to and the turn it is about, for "Open agent". */
export function useDecisionAgent(attentionId: string) {
  const { scope } = useAgentWorkEnv();
  const { entries } = useNeedsYou(scope);
  const entry = entries.find((item) => item.id === attentionId);
  if (!entry) return undefined;
  let turnId: string | undefined;
  if (entry.kind === "request") turnId = entry.request.turnId;
  if (entry.kind === "turn") turnId = entry.turn.id;
  if (entry.kind === "item") turnId = entry.item.turnId ?? undefined;
  return { agentId: attentionAgent(entry).id, turnId };
}

/** One Needs you decision: what it is, where it comes from, and the owner's response. */
export function Decision({ attentionId }: { attentionId: string }) {
  const { scope, openLink } = useAgentWorkEnv();
  const { needsYou, entries } = useNeedsYou(scope);
  const catalog = useAgentCatalog(scope);
  const source = useEntrySource(scope.organizationId);
  const now = useNow(true, 60_000);
  const selected = entries.find((entry) => entry.id === attentionId);
  if (!selected) {
    if (needsYou.isPending) return <LoadingRows rows={3} label="Loading decision" />;
    if (needsYou.error)
      return (
        <ErrorState
          error={needsYou.error}
          noun="decision"
          onRetry={() => void needsYou.refetch()}
        />
      );
    return (
      <EmptyState
        icon={CheckCheck}
        title="This item no longer needs you"
        description="It may have been answered, dismissed, or expired. Choose another decision from the inbox."
      />
    );
  }
  const agent = attentionAgent(selected);
  const place = source(selected);
  const link = place.link;
  return (
    <KeyboardAvoidingView className="flex-1">
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-6 p-5 pb-12"
        {...keyboardDismissProps}
      >
        <View className="gap-2">
          <Text className="text-xl font-semibold" accessibilityRole="header">
            {selected.subject}
          </Text>
          <View className="flex-row flex-wrap items-center gap-2">
            <WorkStatusTag status={{ tone: "attention", label: detailLabels[selected.group] }} />
            <AttentionAgentAvatar
              avatar={catalog.data?.agents.find((item) => item.id === agent.id)?.avatar ?? null}
              name={agent.name}
            />
            <Text className="text-xs text-muted-foreground">
              Waiting {formatRelativeTime(selected.createdAt, now)}
            </Text>
          </View>
        </View>
        <Section title="From">
          {link ? (
            <Pressable
              role="link"
              pressScale={false}
              onPress={() => openLink(link)}
              className="min-h-8 flex-row items-center gap-2 self-start"
            >
              <Text className="text-sm text-primary">In {place.label}</Text>
              <Icon as={ArrowUpRight} className="size-3.5 text-primary" />
            </Pressable>
          ) : (
            <Text className="text-sm text-muted-foreground">{place.label}</Text>
          )}
        </Section>
        <Section title={selected.group === "Recovery" ? "What happens next" : "Your response"}>
          <AttentionEntryBody key={selected.id} entry={selected} />
        </Section>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
