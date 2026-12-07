import type { AgentRequestView, AgentWorkTurnView } from "@substrate/contracts/agent-work";
import {
  failedWorkNote,
  silentLabel,
  stoppedNeedsYouLabel,
  turnMood,
  turnTone,
} from "@substrate/contracts/agent-work/presentation/status";

import { View } from "react-native";

import { NeedsAttention } from "../attention/needs-attention";
import { useAgentWorkEnv } from "../env";
import { MessageCard } from "../message-card";
import { TechnicalDetails } from "../work-ui";
import { PendingReply } from "./pending-reply";
import { TurnStatus } from "./turn-status";
import { Text } from "@/components/ui/text";
import { useAgentAvatar } from "@/features/agents/queries";
import { TriangleAlert } from "lucide-react-native";

function TurnBody({
  turn,
  agentName,
  uncertainItemIds,
}: {
  turn: AgentWorkTurnView;
  agentName: string;
  uncertainItemIds?: readonly string[];
}) {
  if (turn.status === "failed")
    return (
      <View className="mt-1 gap-1.5">
        <Text className="text-xs text-destructive">{failedWorkNote}</Text>
        {turn.error?.trim() ? <TechnicalDetails>{turn.error}</TechnicalDetails> : null}
      </View>
    );
  if (turn.status === "needs_attention")
    return (
      <MessageCard
        icon={TriangleAlert}
        tone="attention"
        title={stoppedNeedsYouLabel}
        createdAt={turn.finishedAt ?? turn.createdAt}
      >
        <NeedsAttention turn={turn} agentName={agentName} uncertainItemIds={uncertainItemIds} />
      </MessageCard>
    );
  return null;
}

/** "Getting started…" while a turn is assigned, then "Working…". */
function activityLine(turn: AgentWorkTurnView) {
  return turn.status === "assigned" ? "Getting started…" : "Working…";
}

/**
 * A turn under the message it belongs to. Under the agent's own reply it adds only a failure,
 * a stopped card, or "nothing to report"; elsewhere it is a pending reply with its status.
 */
export function TurnWork({
  turn,
  agentName,
  underReply,
  openRequest,
  uncertainItemIds,
  onTranscript,
}: {
  turn: AgentWorkTurnView;
  agentName: string;
  underReply: boolean;
  openRequest?: AgentRequestView;
  uncertainItemIds?: readonly string[];
  onTranscript: (turnId: string) => void;
}) {
  const { scope } = useAgentWorkEnv();
  const avatar = useAgentAvatar(scope, turn.userAgentId);
  const tone = turnTone(turn, openRequest);
  if (underReply)
    return (
      <View className="pl-[60px] pr-4">
        {tone === "muted" ? (
          <Text className="mt-1 text-xs text-muted-foreground">{silentLabel}</Text>
        ) : (
          <TurnBody turn={turn} agentName={agentName} uncertainItemIds={uncertainItemIds} />
        )}
      </View>
    );
  let line: string | undefined;
  if (tone === "muted") line = silentLabel;
  else if (tone === "working") line = activityLine(turn);
  return (
    <PendingReply
      name={agentName}
      avatar={avatar}
      mood={turnMood(turn, openRequest)}
      tone={tone}
      createdAt={turn.createdAt}
      status={<TurnStatus turn={turn} openRequest={openRequest} onTranscript={onTranscript} />}
      line={line}
    >
      <TurnBody turn={turn} agentName={agentName} uncertainItemIds={uncertainItemIds} />
    </PendingReply>
  );
}
