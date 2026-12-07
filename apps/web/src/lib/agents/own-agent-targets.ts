import type { AgentAvatarCode, AgentConfiguration } from "@substrate/contracts/agents";
import type {
  ExternalAssistantConfiguration,
  ExternalProvider,
} from "@substrate/contracts/external-assistants";

import { externalAssistantStatus } from "@/lib/external-assistants/status";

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
  /**
   * An assistant that has not connected yet: it can be added and messaged, and its inbox keeps
   * the work, but it answers only once it connects. Always true for an internal agent.
   */
  connected: boolean;
};

type AgentRow = Pick<AgentConfiguration, "id" | "organizationId" | "name" | "avatar" | "enabled">;
type AssistantRow = Pick<
  ExternalAssistantConfiguration,
  "id" | "organizationId" | "name" | "avatar" | "enabled" | "provider" | "connection"
>;

/**
 * The owner's agents and assistants in this workspace that are on, by name: every picker offers
 * these, through this one rule. One that is off cannot read or post, and a cached list of another
 * workspace is never offered; the server would refuse both. An assistant that is on but has not
 * connected yet is offered, as an agent whose desktop is offline is.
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
        ? [
            {
              id: agent.id,
              name: agent.name,
              avatar: agent.avatar,
              kind: "agent",
              provider: null,
              connected: true,
            },
          ]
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
              connected: externalAssistantStatus(assistant) === "connected",
            },
          ]
        : [],
    ),
  ].toSorted((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** The quiet note on a picker row whose assistant has not connected yet. */
export const notConnectedYet = "Not connected yet";
