import {
  agentSettingsPageDescriptions,
  agentSettingsPageLabels,
  agentSettingsPages,
} from "@substrate/contracts/agent-work/presentation/agent-sections";

import { AgentsScreen } from "@/components/agent-work/app/agents-screen";
import { AgentSettingsPageView } from "@/components/agents/settings/agent-settings-page";
import { AgentAppearanceSheet } from "@/components/messaging/conversation/agent-appearance-sheet";
import { Text } from "@/components/ui/text";
import { WorkspaceScreen } from "@/components/workspace/screen";
import { useWorkspace } from "@/features/workspace/context";
import { asHref } from "@/features/workspace/routes";
import { useWorkspaceNavigation } from "@/features/workspace/use-workspace-navigation";
import { firstParam } from "@/lib/navigation";
import { router, useLocalSearchParams } from "expo-router";

export default function AgentSettingsRoute() {
  const params = useLocalSearchParams<{ agentId: string; page: string }>();
  const navigation = useWorkspaceNavigation();
  const { organizationId } = useWorkspace();
  const agentId = firstParam(params.agentId) ?? "";
  const requested = firstParam(params.page);
  const page = agentSettingsPages.find((item) => item === requested) ?? "overview";
  // Appearance is a panel over whatever opened it, as in conversations.
  if (page === "appearance")
    return (
      <WorkspaceScreen>
        <AgentAppearanceSheet
          organizationId={organizationId}
          agentId={agentId}
          onClose={() => navigation.back(`/agents/${agentId}`)}
        />
      </WorkspaceScreen>
    );
  return (
    <AgentsScreen title={agentSettingsPageLabels[page]}>
      <Text className="px-4 pt-3 text-xs text-muted-foreground">
        {agentSettingsPageDescriptions[page]}
      </Text>
      <AgentSettingsPageView
        agentId={agentId}
        page={page}
        onOpenRoutine={(routineId) =>
          router.push(asHref(`/agents/${agentId}/routines/${routineId}`))
        }
        onDeleted={() => router.dismissTo(asHref("/agents"))}
      />
    </AgentsScreen>
  );
}
