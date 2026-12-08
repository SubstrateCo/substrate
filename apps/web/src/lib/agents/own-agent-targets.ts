import type { AgentAvatarCode, AgentView } from "@substrate/contracts/agents";
import type { ExternalProvider } from "@substrate/contracts/external-assistants";

import { assistantReachable } from "@/lib/external-assistants/status";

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

/**
 * The owner's agents and assistants in this workspace that are on, by name: every picker offers
 * these, through this one rule. One that is off cannot read or post, and a cached list of another
 * workspace is never offered; the server would refuse both. An assistant that is on but has not
 * connected yet is offered, as an agent whose desktop is offline is.
 */
export function ownAgentTargets(
  organizationId: string,
  agents: readonly AgentView[] = [],
): OwnAgentTarget[] {
  return agents
    .flatMap((agent): OwnAgentTarget[] => {
      if (!agent.enabled || agent.organizationId !== organizationId) return [];
      const common = { id: agent.id, name: agent.name, avatar: agent.avatar };
      return agent.kind === "harness"
        ? [{ ...common, kind: "agent", provider: null, connected: true }]
        : [
            {
              ...common,
              kind: "assistant",
              provider: agent.provider,
              connected: assistantReachable(agent),
            },
          ];
    })
    .toSorted((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** The quiet note on a picker row whose assistant has not connected yet. */
export const notConnectedYet = "Not connected yet";
