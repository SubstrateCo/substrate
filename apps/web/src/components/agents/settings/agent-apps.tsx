import {
  agentOptionalAppIds,
  type AgentConfiguration,
  type AgentOptionalAppId,
} from "@substrate/contracts/agents";

import { AgentAppsView } from "./agent-apps-view";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { savedAgentInput } from "@/lib/agents/saved-agent";
import { useAgentMutations } from "@/queries/agents/mutations";

/** The optional Substrate apps the agent uses. It always keeps the core tools. */
export function AgentApps({ agent }: { agent: AgentConfiguration }) {
  const { userId } = useWorkspaceScope();
  const apps = useOrganizationApps();
  const { save } = useAgentMutations(userId);
  const shown = save.isPending && save.variables.id === agent.id ? save.variables : agent;
  const disabledApps = shown.disabledApps ?? [];
  const available = agentOptionalAppIds.filter((app) => apps.enabled(app));
  if (!available.length) return null;
  return (
    <AgentAppsView
      apps={available.map((app) => ({ app, enabled: !disabledApps.includes(app) }))}
      saving={save.isPending}
      error={save.variables?.id === agent.id ? save.error : null}
      onChange={(app: AgentOptionalAppId, enabled) => {
        save.reset();
        save.mutate(
          savedAgentInput(agent, {
            disabledApps: enabled
              ? agent.disabledApps.filter((disabled) => disabled !== app)
              : [...agent.disabledApps, app],
          }),
        );
      }}
    />
  );
}
