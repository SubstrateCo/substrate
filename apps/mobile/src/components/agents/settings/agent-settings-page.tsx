import type { AgentSettingsPage } from "@substrate/contracts/agent-work/presentation/agent-sections";

import type { ReactNode } from "react";
import { ScrollView, View } from "react-native";

import { DesktopNote } from "../runtime-choice";
import { GeneralSettings } from "./general-settings";
import { AgentApps, RunSettingsPage } from "./run-settings";
import { useAgentWorkEnv } from "@/components/agent-work/env";
import { CompactNotice } from "@/components/agent-work/message-card";
import { Routines } from "@/components/agent-work/routines/routines";
import { Subscriptions } from "@/components/agent-work/subscriptions/subscriptions";
import { useAgentCatalog } from "@/features/agents/queries";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { Laptop, Unlink } from "lucide-react-native";

function DeviceOnly({ homeDeviceName }: { homeDeviceName?: string }) {
  return (
    <DesktopNote
      text={homeDeviceName ? `Edit on ${homeDeviceName}` : "Choose a home desktop in run settings"}
    />
  );
}

/**
 * One page of an agent's settings. Memory, skill files and MCP connections live on its home
 * desktop, so those pages say where to edit them.
 */
export function AgentSettingsPageView({
  agentId,
  page,
  onOpenRoutine,
  onDeleted,
}: {
  agentId: string;
  page: AgentSettingsPage;
  onOpenRoutine: (routineId: string) => void;
  onDeleted: () => void;
}) {
  const { scope } = useAgentWorkEnv();
  const catalog = useAgentCatalog(scope);
  const agent = catalog.data?.agents.find((item) => item.id === agentId);
  const settings = catalog.data?.runSettings.find((item) => item.agentId === agentId);
  if (!agent) {
    if (catalog.isPending) return <LoadingRows rows={4} label="Loading agent settings" />;
    if (catalog.error)
      return (
        <ErrorState
          error={catalog.error}
          noun="agent settings"
          onRetry={() => void catalog.refetch()}
        />
      );
    return (
      <EmptyState
        icon={Unlink}
        title="Agent unavailable"
        description="This agent may have been deleted or you may no longer have access."
      />
    );
  }
  const device = settings?.homeDevice?.name;
  let body: ReactNode = null;
  switch (page) {
    case "overview":
      body = <GeneralSettings key={agent.id} scope={scope} agent={agent} onDeleted={onDeleted} />;
      break;
    case "running":
      body = <RunSettingsPage scope={scope} agent={agent} settings={settings} />;
      break;
    case "routines":
      body = <Routines agentId={agent.id} onOpen={onOpenRoutine} />;
      break;
    case "subscriptions":
      body = <Subscriptions agentId={agent.id} name={agent.name} />;
      break;
    case "memory":
      body = (
        <View className="p-4">
          <CompactNotice
            icon={Laptop}
            title={
              device ? `Memory is stored on ${device}` : "Memory is stored on its home desktop"
            }
            description={
              device
                ? `Open Substrate on ${device} to see and edit its memory.`
                : "Open the desktop app that runs this agent to see and edit its memory."
            }
          />
        </View>
      );
      break;
    case "skills":
      body = (
        <ScrollView contentContainerClassName="gap-6 p-4 pb-12">
          <AgentApps scope={scope} agent={agent} />
          <DeviceOnly homeDeviceName={device} />
        </ScrollView>
      );
      break;
    case "appearance":
      // The route shows the appearance panel itself.
      break;
    case "mcps":
      body = (
        <View className="p-4">
          <DeviceOnly homeDeviceName={device} />
        </View>
      );
      break;
  }
  return <>{body}</>;
}
