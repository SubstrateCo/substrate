import type { AgentRequestView, AgentWorkTurnView } from "@substrate/contracts/agent-work";
import { outputLink } from "@substrate/contracts/agent-work/presentation/links";
import { isOpenRequest } from "@substrate/contracts/agent-work/presentation/requests/requests";
import { sessionKindLabels, turnTone } from "@substrate/contracts/agent-work/presentation/status";
import { transcriptBody } from "@substrate/contracts/agent-work/presentation/transcript/transcript";
import { usageLabel } from "@substrate/contracts/agent-work/presentation/transcript/usage";
import { formatDateTime } from "@substrate/contracts/format/date";

import { useQuery } from "@tanstack/react-query";

import { isValidElement, type ReactNode } from "react";
import { ScrollView, View } from "react-native";

import { useAgentWorkEnv } from "../env";
import { CompactNotice } from "../message-card";
import { PendingButton } from "../pending-button";
import { RecordName } from "../requests/proposal-preview";
import { useStopTurn, useTurnLabel } from "../turns/turn-status";
import { TechnicalDetails, toneText } from "../work-ui";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { workLinks } from "@/features/agent-work/links";
import {
  agentStatusOptions,
  conversationWorkOptions,
  turnOptions,
} from "@/features/agent-work/queries";
import { useConversations } from "@/features/messaging/queries/conversations/use-conversations";
import { useRealtimeLive } from "@/features/presence/use-presence";
import { isAccessError } from "@/features/records/format";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { cn } from "@/lib/utils";
import { needsYouOptions } from "@/queries/workspace/options";
import { ChevronRight, History, Laptop, Square } from "lucide-react-native";

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View className="flex-row gap-4">
      <Text className="w-16 text-xs text-muted-foreground">{label}</Text>
      <View className="min-w-0 flex-1 flex-row flex-wrap gap-x-2">
        {isValidElement(children) ? children : <Text className="text-xs">{children}</Text>}
      </View>
    </View>
  );
}

/** What the server knows about a run: when, why, from and to where, and its token use. */
function RunDetails({ turn }: { turn: AgentWorkTurnView }) {
  const { scope } = useAgentWorkEnv();
  const conversations = useConversations(scope.organizationId);
  const canOpen = (conversationId: string) =>
    conversations.data?.some((conversation) => conversation.id === conversationId) ?? false;
  const diagnostic = turn.error?.trim() || undefined;
  const wakeReason = turn.wakeReasons.join(" · ") || undefined;
  const replies = turn.outputs.flatMap((entry) => (entry.kind === "message" ? [entry] : []));
  return (
    <Collapsible defaultOpen className="border-b border-border px-5 py-3">
      <CollapsibleTrigger className="min-h-8 flex-row items-center gap-1 self-start">
        <Icon as={ChevronRight} className="size-3.5 text-muted-foreground" />
        <Text className="text-xs font-medium text-muted-foreground">Run details</Text>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <View className="gap-1.5 pt-2">
          <Detail label="Started">{formatDateTime(turn.startedAt ?? turn.createdAt)}</Detail>
          <Detail label="Session">{sessionKindLabels[turn.sessionKind]}</Detail>
          {wakeReason ? <Detail label="Why">{wakeReason}</Detail> : null}
          {turn.sourceMessages.length ? (
            <Detail label="From">
              <View className="gap-1">
                {turn.sourceMessages.map((source) => (
                  <RecordName
                    key={source.messageId}
                    kind="conversation"
                    record={
                      canOpen(source.conversationId)
                        ? {
                            access: "visible",
                            label: "The message",
                            link: workLinks.message(source.conversationId, source.messageId),
                          }
                        : { access: "hidden" }
                    }
                  />
                ))}
              </View>
            </Detail>
          ) : null}
          {replies.length ? (
            <Detail label="Output">
              <View className="gap-1">
                {replies.map((entry) => (
                  <RecordName
                    key={entry.id}
                    kind="conversation"
                    record={
                      canOpen(entry.conversationId)
                        ? {
                            access: "visible",
                            label: "The reply",
                            link: outputLink(workLinks, entry),
                          }
                        : { access: "hidden" }
                    }
                  />
                ))}
              </View>
            </Detail>
          ) : null}
          <Detail label="Usage">{usageLabel(turn.usage)}</Detail>
          {diagnostic ? (
            <Detail label="Error">
              <TechnicalDetails>{diagnostic}</TechnicalDetails>
            </Detail>
          ) : null}
        </View>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** The transcript header's status and Stop, beside the title. */
export function TranscriptStatus({
  turn,
  requests,
}: {
  turn?: AgentWorkTurnView;
  requests: readonly AgentRequestView[];
}) {
  const { scope } = useAgentWorkEnv();
  const { onStop, stopping } = useStopTurn(scope, turn);
  if (!turn) return null;
  return <TranscriptLabel turn={turn} requests={requests} onStop={onStop} stopping={stopping} />;
}

function TranscriptLabel({
  turn,
  requests,
  onStop,
  stopping,
}: {
  turn: AgentWorkTurnView;
  requests: readonly AgentRequestView[];
  onStop?: () => void;
  stopping: boolean;
}) {
  const open = requests.find((entry) => entry.turnId === turn.id && isOpenRequest(entry));
  const label = useTurnLabel(turn, open);
  const tone = turnTone(turn, open);
  return (
    <View className="flex-row items-center gap-1">
      <Text
        className={cn("max-w-32 text-xs text-muted-foreground", toneText[tone])}
        style={{ fontVariant: ["tabular-nums"] }}
        numberOfLines={1}
      >
        {label}
      </Text>
      {onStop ? (
        <PendingButton
          size="sm"
          variant="ghost"
          className="min-h-9"
          icon={Square}
          pending={stopping}
          label="Stop"
          onPress={onStop}
        />
      ) : null}
    </View>
  );
}

/** The turn and the requests it may hold, from wherever the transcript opened. */
export function useTranscriptTurn(turnId: string, conversationId?: string) {
  const { scope } = useAgentWorkEnv();
  const found = useQuery(turnOptions(scope, turnId));
  const needsYou = useQuery({ ...needsYouOptions(scope), enabled: !conversationId });
  const work = useQuery({
    ...conversationWorkOptions(scope, conversationId ?? ""),
    enabled: !!conversationId,
  });
  const statuses = useQuery(agentStatusOptions(scope, useRealtimeLive()));
  const requests = (conversationId ? work.data?.requests : needsYou.data?.requests) ?? [];
  const status = statuses.data?.find((entry) => entry.userAgentId === found.data?.userAgentId);
  return { found, requests, status };
}

/**
 * A turn's transcript on a phone: the run details the server keeps, then where the steps are.
 * Steps stay on the agent's home desktop, so the phone says where to open them.
 */
export function TurnTranscript({
  turnId,
  agentId,
  conversationId,
}: {
  turnId: string;
  agentId?: string;
  conversationId?: string;
}) {
  const { found, status } = useTranscriptTurn(turnId, conversationId);
  const turn = agentId && found.data?.userAgentId !== agentId ? undefined : found.data;
  const gone = (found.isSuccess && !turn) || isAccessError(found.error);
  const body = transcriptBody({
    unavailable: gone ? "This work is no longer available." : undefined,
    device: status?.device?.name,
    turn: { loading: found.isPending, loaded: !!turn, finishedAt: turn?.finishedAt },
    local: turn ? false : undefined,
    events: { loaded: false, pending: false },
    error: found.error,
  });
  if (body.kind === "unavailable") return <EmptyState title={body.reason} />;
  if (body.kind === "error")
    return <ErrorState error={body.error} noun="transcript" onRetry={() => void found.refetch()} />;
  if (!turn || body.kind === "loading") return <LoadingRows rows={4} label="Loading transcript" />;
  return (
    <ScrollView contentContainerClassName="pb-12">
      <RunDetails turn={turn} />
      <View className="px-5 py-4">
        {body.kind === "removed" ? (
          <CompactNotice
            icon={History}
            title="Older steps were removed"
            description="Desktops keep a turn’s steps for 90 days after it ends. Its replies and run details stay."
          />
        ) : (
          <CompactNotice
            icon={Laptop}
            title="The transcript is on another desktop"
            description={body.kind === "elsewhere" ? body.notice : undefined}
          />
        )}
      </View>
    </ScrollView>
  );
}
