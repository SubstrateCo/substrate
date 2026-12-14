import type { HarnessCatalog } from "@substrate/contracts/agents";
import type { IpcValue } from "@substrate/contracts/desktop/ipc";
import {
  harnessIdSchema,
  type HarnessLocalScope,
  type HarnessMcpServer,
  type HarnessSkill,
} from "@substrate/contracts/harness-runtime";
import { rendererLocalSchemas, type LocalHarnessMethod } from "@substrate/contracts/harness/ipc";

import type { z } from "zod";

type MainLocalMethod = "chooseWorkspace" | "clearWorkspace";
export type NativeLocalMethod = Exclude<LocalHarnessMethod, MainLocalMethod>;

/** The MCP connections an agent uses, as its sessions receive them. */
export interface LocalMcpServers {
  forAgent(organizationId: string, agentId: string): Promise<HarnessMcpServer[]>;
}

export interface LocalWorkspaces {
  get(organizationId: string, agentId: string): Promise<string | null>;
  set(organizationId: string, agentId: string, path: string | null): Promise<void>;
}

export class AgentNotHomedHere extends Error {
  constructor() {
    super("Edit this agent's skills and MCP connections on its home desktop.");
    this.name = "AgentNotHomedHere";
  }
}

export function requireHomedHere(catalog: HarnessCatalog, agentId: string) {
  const agent = catalog.agents.find((entry) => entry.id === agentId);
  if (!agent) throw new Error("Agent not found.");
  const settings = catalog.runSettings.find((entry) => entry.agentId === agentId);
  if (!settings?.homeDevice?.current) throw new AgentNotHomedHere();
  return agent;
}

export function homedAgents(catalog: HarnessCatalog) {
  const home = new Set<string>();
  for (const entry of catalog.runSettings) {
    if (entry.homeDevice?.current) home.add(entry.agentId);
  }
  return catalog.agents.filter((agent) => home.has(agent.id));
}

/** The agents homed on this desktop, by the organization each one works in. */
export function homedAgentsByOrganization(catalog: HarnessCatalog) {
  const organizations = new Map<string, HarnessCatalog["agents"]>();
  for (const agent of homedAgents(catalog)) {
    const group = organizations.get(agent.organizationId);
    if (group) group.push(agent);
    else organizations.set(agent.organizationId, [agent]);
  }
  return organizations;
}

export function prepareLocalInput(
  method: "saveSkill",
  value: IpcValue,
  organizationId: string,
): HarnessLocalScope & { skill: HarnessSkill };
export function prepareLocalInput<M extends Exclude<NativeLocalMethod, "saveSkill">>(
  method: M,
  value: IpcValue,
  organizationId: string,
): z.output<(typeof rendererLocalSchemas)[M]> & { organizationId: string };
export function prepareLocalInput(
  method: NativeLocalMethod,
  value: IpcValue,
  organizationId: string,
): object;
export function prepareLocalInput(
  method: NativeLocalMethod,
  value: IpcValue,
  organizationId: string,
) {
  if (method === "saveSkill") {
    const { harness, agentId, ...skill } = rendererLocalSchemas.saveSkill.parse(value);
    return {
      organizationId,
      agentId,
      harness,
      skill: { ...skill, id: harnessIdSchema.parse(skill.id ?? skill.name) },
    };
  }
  return { ...rendererLocalSchemas[method].parse(value), organizationId };
}
