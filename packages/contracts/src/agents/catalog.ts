import {
  externalAssistantConfiguration,
  externalLabel,
} from "../external-assistants/configuration.ts";
import { harnessKinds } from "../harness-runtime/kinds.ts";
import { agentAvatarCode } from "./avatar.ts";
import {
  agentDisabledApps,
  agentInstructions,
  agentMaxConcurrentTurns,
  agentModel,
  agentName,
  agentRunSettings,
  executionLimits,
  harnessAgentConfiguration,
  type AgentConfiguration,
} from "./input.ts";
import { z } from "zod";

/**
 * An agent of either kind: the fields every agent has, then its kind's own. `harness`: its home
 * desktop runs it, with a harness, model and run settings. `external`: another provider's
 * assistant, with its connection.
 */
export const agentView = z.discriminatedUnion("kind", [
  harnessAgentConfiguration,
  externalAssistantConfiguration,
]);
export type AgentView = z.infer<typeof agentView>;

export const agentCatalogSchema = z.object({
  /** The owner's agents of both kinds. */
  agents: z.array(agentView),
  /** The workspace of each listed agent, by name. A host shows it in its agents' MCP server. */
  organizations: z.array(z.object({ id: z.string(), name: z.string() })).default([]),
  /** The run settings of each harness agent. */
  runSettings: z.array(agentRunSettings),
  /**
   * The server's public base URL. An external agent's MCP URL is `externalMcpUrl(serverUrl, id)`.
   * The app's own origin is not it: the desktop app and the dev server only proxy the app's API.
   */
  serverUrl: z.string(),
});
export type AgentCatalog = z.infer<typeof agentCatalogSchema>;

/** The catalog a home desktop runs: the harness agents with their run settings. */
export type HarnessCatalog = Omit<AgentCatalog, "agents" | "serverUrl"> & {
  agents: AgentConfiguration[];
};

/** The harness agents of a catalog: a host runs them and never an external agent. */
export function harnessCatalog({
  agents,
  organizations,
  runSettings,
}: AgentCatalog): HarnessCatalog {
  return {
    agents: agents.flatMap((agent) => (agent.kind === "harness" ? [agent] : [])),
    organizations,
    runSettings,
  };
}

/**
 * Changes only the supplied fields of an agent of either kind: the one write of every agent's
 * settings. The fields after `avatar` are one kind's own: `label`, the account label, is an
 * external agent's, and a null label removes it; the runtime fields are a harness agent's, and a
 * null model goes back to its harness's default.
 */
export const updateAgentInput = z.strictObject({
  id: z.uuid(),
  name: agentName.optional(),
  instructions: agentInstructions.optional(),
  enabled: z.boolean().optional(),
  disabledApps: agentDisabledApps.optional(),
  avatar: agentAvatarCode.optional(),
  label: externalLabel.nullable().optional(),
  harness: z.enum(harnessKinds).optional(),
  model: agentModel.nullable().optional(),
  memoryModel: agentModel.nullable().optional(),
  maxConcurrentTurns: agentMaxConcurrentTurns.optional(),
  executionLimits: executionLimits.optional(),
  isDefault: z.boolean().optional(),
  substrateGuide: z.boolean().optional(),
});
export type UpdateAgentInput = z.input<typeof updateAgentInput>;
/** The avatar picker's change: a new look, through the same update. */
export type AgentAvatarChange = Required<Pick<UpdateAgentInput, "id" | "avatar">>;
export type UpdateAgentValues = z.output<typeof updateAgentInput>;
