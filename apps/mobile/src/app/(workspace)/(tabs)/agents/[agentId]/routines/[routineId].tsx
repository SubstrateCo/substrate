import { AgentsScreen } from "@/components/agent-work/app/agents-screen";
import { RoutineDetail } from "@/components/agent-work/routines/routine-detail";
import { useAgentCatalog } from "@/features/agents/queries";
import { useWorkspace } from "@/features/workspace/context";
import { useWorkspaceNavigation } from "@/features/workspace/use-workspace-navigation";
import { firstParam } from "@/lib/navigation";
import { useLocalSearchParams } from "expo-router";

export default function RoutineRoute() {
  const params = useLocalSearchParams<{ agentId: string; routineId: string; revision?: string }>();
  const { userId, organizationId } = useWorkspace();
  const navigation = useWorkspaceNavigation();
  const agentId = firstParam(params.agentId) ?? "";
  const revision = Number(firstParam(params.revision));
  const catalog = useAgentCatalog({ userId, organizationId });
  const name = catalog.data?.agents.find((agent) => agent.id === agentId)?.name ?? "Agent";
  return (
    <AgentsScreen title="Routine">
      <RoutineDetail
        agentId={agentId}
        agentName={name}
        routineId={firstParam(params.routineId) ?? ""}
        revision={Number.isInteger(revision) && revision > 0 ? revision : undefined}
        onDeleted={() => navigation.back(`/agents/${agentId}/settings/routines`)}
      />
    </AgentsScreen>
  );
}
