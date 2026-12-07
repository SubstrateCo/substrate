import type {
  deleteAgentInput,
  SaveAgentInput,
  SaveAgentTriggersInput,
} from "@substrate/contracts/agents";
import { readResult } from "@substrate/contracts/http-result";

import { api } from "@/api/client";
import { listAgents } from "@/features/messaging/api/context";
import type { z } from "zod";

export const agentRequests = {
  /** The account's agents in this workspace, with each one's desktop and triggers. */
  list: listAgents,
  save: (json: SaveAgentInput) => readResult(api.agents.actors.save.$post({ json })),
  remove: (json: z.input<typeof deleteAgentInput>) =>
    readResult(api.agents.actors.delete.$post({ json })),
  triggers: (json: SaveAgentTriggersInput) =>
    readResult(api.agents.actors.triggers.$post({ json })),
};

export type AgentCatalog = Awaited<ReturnType<typeof listAgents>>;
export type AgentConfig = AgentCatalog["agents"][number];
