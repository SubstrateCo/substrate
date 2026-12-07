import type { AgentAvatarCode, AgentConfiguration } from "@substrate/contracts/agents";
import type {
  ExternalAssistantConfiguration,
  ExternalProvider,
} from "@substrate/contracts/external-assistants";

/**
 * One of the owner's agents that a picker offers: an internal agent or an external assistant.
 * The server takes either ID where it takes an agent ID, so pickers send `id` as an agent ID.
 * Branch on `kind` before calling an API that only internal agents have.
 */
export type OwnAgentTarget = {
  id: string;
  name: string;
  avatar: AgentAvatarCode;
  kind: "agent" | "assistant";
  /** Set only for an external assistant. */
  provider: ExternalProvider | null;
};

type AgentRow = Pick<AgentConfiguration, "id" | "organizationId" | "name" | "avatar" | "enabled">;
type AssistantRow = Pick<
  ExternalAssistantConfiguration,
  "id" | "organizationId" | "name" | "avatar" | "enabled" | "provider"
>;

/**
 * The owner's enabled agents and assistants in this workspace, by name. A cached list of another
 * workspace, or a disabled one, is never offered: the server would refuse it.
 */
export function ownAgentTargets(
  organizationId: string,
  agents: readonly AgentRow[] = [],
  assistants: readonly AssistantRow[] = [],
): OwnAgentTarget[] {
  const here = (row: { organizationId: string; enabled: boolean }) =>
    row.enabled && row.organizationId === organizationId;
  return [
    ...agents.flatMap((agent): OwnAgentTarget[] =>
      here(agent)
        ? [{ id: agent.id, name: agent.name, avatar: agent.avatar, kind: "agent", provider: null }]
        : [],
    ),
    ...assistants.flatMap((assistant): OwnAgentTarget[] =>
      here(assistant)
        ? [
            {
              id: assistant.id,
              name: assistant.name,
              avatar: assistant.avatar,
              kind: "assistant",
              provider: assistant.provider,
            },
          ]
        : [],
    ),
  ].toSorted((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
