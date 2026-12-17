import type { AgentConfiguration } from "../agents/input.ts";
import type { AppId } from "../apps/index.ts";
import type { HarnessAgent, HarnessConfiguration } from "../harness-runtime/configuration.ts";
import { startupInstructions } from "./defaults.ts";
import { gatewayToolNames } from "./gateway.ts";
import { enabledStartupSkills, retiredStartupSkillIds, startupSkills } from "./skills/registry.ts";
import { leaseTools } from "./tools/registry.ts";

/** The agent fields that decide how the runtime runs it. */
export type RuntimeAgentDefinition = Pick<
  AgentConfiguration,
  | "id"
  | "name"
  | "instructions"
  | "harness"
  | "model"
  | "memoryModel"
  | "enabled"
  | "disabledApps"
  | "substrateGuide"
>;

/** The organization's enabled apps, without the ones the agent goes without. */
export function agentApps(
  enabledApps: readonly AppId[],
  agent: Pick<AgentConfiguration, "disabledApps">,
): AppId[] {
  return enabledApps.filter((app) => !agent.disabledApps.some((disabled) => disabled === app));
}

function harnessAgent(
  organizationId: string,
  agent: RuntimeAgentDefinition,
  enabledApps: readonly AppId[],
  organizationName?: string,
): HarnessAgent {
  const apps = agentApps(enabledApps, agent);
  const installed = enabledStartupSkills(apps);
  const configured: HarnessAgent = {
    id: agent.id,
    name: agent.name,
    organizationName,
    harness: agent.harness,
    model: agent.model,
    memoryModel: agent.memoryModel,
    enabled: agent.enabled,
    instructions: agent.substrateGuide
      ? `${startupInstructions({ ...agent, organizationId }, apps)}${agent.instructions}`
      : agent.instructions,
    managedSkills: [
      ...startupSkills.map((skill) => ({
        ...skill,
        installed: installed.includes(skill),
      })),
      ...retiredStartupSkillIds.map((id) => ({
        id,
        name: id,
        description: "",
        content: "",
        installed: false,
      })),
    ],
    tools: {
      main: [...leaseTools("main", apps), ...gatewayToolNames],
      keeper: leaseTools("keeper", apps),
    },
  };
  if (organizationName) {
    configured.directoryName = `${organizationName.slice(0, 40)}--${agent.name.slice(0, 40)}`;
    configured.sessionTitle = `${organizationName} · ${agent.name}`.slice(0, 256);
  }
  return configured;
}

/** The runtime configuration of an organization's agents. */
export function harnessConfiguration(input: {
  organizationId: string;
  /** The workspace's name, when the host knows it. The agents' MCP server shows it. */
  organizationName?: string;
  agents: readonly RuntimeAgentDefinition[];
  enabledApps?: readonly AppId[];
}): HarnessConfiguration {
  return {
    organizationId: input.organizationId,
    agents: input.agents.map((agent) =>
      harnessAgent(input.organizationId, agent, input.enabledApps ?? [], input.organizationName),
    ),
  };
}
