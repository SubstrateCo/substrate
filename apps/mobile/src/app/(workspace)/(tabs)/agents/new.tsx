import { AgentsScreen } from "@/components/agent-work/app/agents-screen";
import { NewAgentWizard } from "@/components/agents/new-agent-wizard";
import { agentsHref } from "@/features/agent-work/use-agent-work-env";
import { useWorkspace } from "@/features/workspace/context";
import { asHref } from "@/features/workspace/routes";
import { router } from "expo-router";

export default function NewAgentRoute() {
  const { userId, organizationId } = useWorkspace();
  return (
    <AgentsScreen title="New agent">
      <NewAgentWizard
        scope={{ userId, organizationId }}
        onCreated={(agentId) => router.replace(asHref(agentsHref.agent(agentId)))}
      />
    </AgentsScreen>
  );
}
