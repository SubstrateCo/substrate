import { AgentsScreen } from "@/components/agent-work/app/agents-screen";
import { Decision, useDecisionAgent } from "@/components/agent-work/app/decision";
import { useAgentWorkEnv } from "@/components/agent-work/env";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { firstParam } from "@/lib/navigation";
import { useLocalSearchParams } from "expo-router";
import { ArrowRight } from "lucide-react-native";

function OpenAgent({ attentionId }: { attentionId: string }) {
  const { openAgent } = useAgentWorkEnv();
  const agent = useDecisionAgent(attentionId);
  if (!agent) return null;
  return (
    <Button
      variant="ghost"
      size="sm"
      onPress={() => openAgent(agent.agentId, { view: "work", turnId: agent.turnId })}
    >
      <Text>Open agent</Text>
      <Icon as={ArrowRight} className="size-4 text-foreground" />
    </Button>
  );
}

export default function DecisionRoute() {
  const params = useLocalSearchParams<{ attentionId: string }>();
  const attentionId = decodeURIComponent(firstParam(params.attentionId) ?? "");
  return (
    <AgentsScreen title="Needs you" actions={<OpenAgent attentionId={attentionId} />}>
      <Decision attentionId={attentionId} />
    </AgentsScreen>
  );
}
