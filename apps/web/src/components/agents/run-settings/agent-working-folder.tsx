import type { AgentConfiguration } from "@substrate/contracts/agents";

import { useQuery } from "@tanstack/react-query";

import { AgentWorkingFolderView, type WorkingFolder } from "./agent-working-folder-view";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useAgentConfigurationMutations } from "@/queries/agents/configuration-mutations";
import {
  localAgentConfiguration,
  localConfigurationOptions,
} from "@/queries/agents/local-configuration";

export function AgentWorkingFolder({
  agent,
  homeDevice,
}: {
  agent: AgentConfiguration;
  homeDevice: { name: string; current: boolean } | null;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const local = localAgentConfiguration(
    userId,
    organizationId,
    agent.id,
    agent.harness,
    !!homeDevice?.current,
  );
  const configuration = useQuery(localConfigurationOptions(userId, local));
  const { chooseWorkspace, clearWorkspace } = useAgentConfigurationMutations(local);
  const folder: WorkingFolder = local
    ? { kind: "here", path: configuration.data?.workspace ?? null, reading: !configuration.data }
    : { kind: "elsewhere", deviceName: homeDevice?.name ?? null };
  return (
    <AgentWorkingFolderView
      folder={folder}
      choosing={chooseWorkspace.isPending}
      clearing={clearWorkspace.isPending}
      error={chooseWorkspace.error ?? clearWorkspace.error}
      onChoose={() => {
        clearWorkspace.reset();
        chooseWorkspace.mutate();
      }}
      onClear={() => {
        chooseWorkspace.reset();
        clearWorkspace.mutate();
      }}
    />
  );
}
