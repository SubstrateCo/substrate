import { AgentsScreen } from "@/components/agent-work/app/agents-screen";
import { RoutinesOverview } from "@/components/agent-work/app/routines-overview";
import { agentsHref } from "@/features/agent-work/use-agent-work-env";
import { asHref } from "@/features/workspace/routes";
import { router } from "expo-router";

export default function RoutinesRoute() {
  return (
    <AgentsScreen title="Routines">
      <RoutinesOverview
        onSelect={(agentId, target) =>
          router.push(asHref(agentsHref.agent(agentId, { view: "work", ...target })))
        }
        onManage={(agentId) => router.push(asHref(agentsHref.settings(agentId, "routines")))}
      />
    </AgentsScreen>
  );
}
