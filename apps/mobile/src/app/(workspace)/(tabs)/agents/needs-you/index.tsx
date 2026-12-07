import { AgentsScreen } from "@/components/agent-work/app/agents-screen";
import { NeedsYou } from "@/components/agent-work/app/needs-you";
import { agentsHref } from "@/features/agent-work/use-agent-work-env";
import { asHref } from "@/features/workspace/routes";
import { firstParam } from "@/lib/navigation";
import { router, useLocalSearchParams } from "expo-router";

export default function NeedsYouRoute() {
  const params = useLocalSearchParams<{ agentFilter?: string }>();
  return (
    <AgentsScreen title="Needs you">
      <NeedsYou
        agentFilter={firstParam(params.agentFilter)}
        onAgentFilter={(agentFilter) => router.setParams({ agentFilter })}
        onSelect={(id) => router.push(asHref(agentsHref.needsYou(id)))}
        onCreate={() => router.push(asHref(agentsHref.newAgent()))}
      />
    </AgentsScreen>
  );
}
