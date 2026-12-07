import type { ReactNode } from "react";

import { AgentWorkEnvProvider } from "../env";
import { ScreenHeader, WorkspaceScreen } from "@/components/workspace/screen";
import { useAgentWorkEnv } from "@/features/agent-work/use-agent-work-env";
import { useWorkspaceNavigation } from "@/features/workspace/use-workspace-navigation";

/**
 * A pushed screen of the Agents app: the frame, a header with Back, and the agent-work
 * environment for the views inside.
 */
export function AgentsScreen({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const env = useAgentWorkEnv();
  const navigation = useWorkspaceNavigation();
  return (
    <WorkspaceScreen>
      <AgentWorkEnvProvider value={env}>
        <ScreenHeader title={title} onBack={() => navigation.back("/agents")}>
          {actions}
        </ScreenHeader>
        {children}
      </AgentWorkEnvProvider>
    </WorkspaceScreen>
  );
}
