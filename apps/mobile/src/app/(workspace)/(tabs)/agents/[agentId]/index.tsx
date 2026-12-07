import { View } from "react-native";

import { AgentPage, type AgentPageView } from "@/components/agent-work/app/agent-page";
import { AgentWorkEnvProvider } from "@/components/agent-work/env";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { WorkspaceScreen } from "@/components/workspace/screen";
import { agentsHref, useAgentWorkEnv } from "@/features/agent-work/use-agent-work-env";
import { asHref } from "@/features/workspace/routes";
import { useWorkspaceNavigation } from "@/features/workspace/use-workspace-navigation";
import { firstParam } from "@/lib/navigation";
import { router, useLocalSearchParams } from "expo-router";
import { ArrowLeft } from "lucide-react-native";

const views = ["messages", "work", "settings"] as const;

export default function AgentRoute() {
  const params = useLocalSearchParams<{
    agentId: string;
    view?: string;
    turnId?: string;
    itemId?: string;
    messageId?: string;
  }>();
  const env = useAgentWorkEnv();
  const navigation = useWorkspaceNavigation();
  const agentId = firstParam(params.agentId) ?? "";
  const requested = firstParam(params.view);
  // The phone opens on Work: Messages is the agent's conversation, which opens on its own.
  const view: AgentPageView = views.find((item) => item === requested) ?? "work";
  return (
    <WorkspaceScreen>
      <AgentWorkEnvProvider value={env}>
        <View className="h-12 flex-row items-center px-1">
          <Button
            variant="ghost"
            size="icon"
            onPress={() => navigation.back("/agents")}
            accessibilityLabel="Back to agents"
          >
            <Icon as={ArrowLeft} className="size-5 text-foreground" />
          </Button>
        </View>
        <AgentPage
          agentId={agentId}
          view={view}
          messageId={firstParam(params.messageId)}
          selection={{ turnId: firstParam(params.turnId), itemId: firstParam(params.itemId) }}
          onView={(next) => router.setParams({ view: next, turnId: undefined, itemId: undefined })}
          onSelect={(selection) => router.setParams({ view: "work", ...selection })}
          onTranscript={(turnId) => router.push(asHref(agentsHref.transcript(agentId, turnId)))}
          onConversation={(conversationId, messageId) =>
            navigation.openConversation(conversationId, messageId)
          }
          onSettings={(page) => router.push(asHref(agentsHref.settings(agentId, page)))}
        />
      </AgentWorkEnvProvider>
    </WorkspaceScreen>
  );
}
