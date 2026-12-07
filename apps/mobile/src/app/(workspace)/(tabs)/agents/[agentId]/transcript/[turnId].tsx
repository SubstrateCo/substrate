import { useQuery } from "@tanstack/react-query";

import { useRealtimeLive } from "@/features/presence/use-presence";
import { AgentsScreen } from "@/components/agent-work/app/agents-screen";
import {
  TranscriptStatus,
  TurnTranscript,
  useTranscriptTurn,
} from "@/components/agent-work/transcript/turn-transcript";
import { agentStatusOptions, turnOptions } from "@/features/agent-work/queries";
import { useAgentCatalog } from "@/features/agents/queries";
import { useWorkspace } from "@/features/workspace/context";
import { firstParam } from "@/lib/navigation";
import { useLocalSearchParams } from "expo-router";

function Status({ turnId, conversationId }: { turnId: string; conversationId?: string }) {
  const { found, requests } = useTranscriptTurn(turnId, conversationId);
  return <TranscriptStatus turn={found.data} requests={requests} />;
}

/**
 * A turn's transcript, from the agent's work or from a conversation (`conversationId`). The agent
 * in the path names whose turn it is; "any" when a conversation opened it.
 */
export default function TranscriptRoute() {
  const params = useLocalSearchParams<{
    agentId: string;
    turnId: string;
    conversationId?: string;
  }>();
  const { userId, organizationId } = useWorkspace();
  const scope = { userId, organizationId };
  const agentParam = firstParam(params.agentId);
  const agentId = agentParam === "any" ? undefined : agentParam;
  const turnId = firstParam(params.turnId) ?? "";
  const conversationId = firstParam(params.conversationId);
  const catalog = useAgentCatalog(scope);
  const turn = useQuery(turnOptions(scope, turnId)).data;
  const statuses = useQuery(agentStatusOptions(scope, useRealtimeLive())).data;
  const owner = agentId ?? turn?.userAgentId;
  const name =
    catalog.data?.agents.find((agent) => agent.id === owner)?.name ??
    statuses?.find((status) => status.userAgentId === owner)?.agent.name ??
    "Agent";
  return (
    <AgentsScreen
      title={`${name} · transcript`}
      actions={<Status turnId={turnId} conversationId={conversationId} />}
    >
      <TurnTranscript turnId={turnId} agentId={agentId} conversationId={conversationId} />
    </AgentsScreen>
  );
}
