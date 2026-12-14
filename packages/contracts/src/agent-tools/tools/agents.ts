import { saveAgentInput } from "../../agents/input.ts";
import { requestId } from "./shared.ts";
import { z } from "zod";

const agent = z.strictObject({
  id: z.uuid(),
  actorId: z.uuid(),
  name: z.string(),
  enabled: z.boolean(),
});
const { name, instructions } = saveAgentInput.shape;

export const agentTools = {
  list_agents: {
    title: "List agents",
    description:
      "Find your owner's agents in this workspace, including yourself and disabled agents. Filter by partial name or agentId. Set includeInstructions only to inspect responsibilities or revise instructions. Keep instructions private.",
    agentOnly: true,
    readOnly: true,
    input: z.strictObject({
      query: z.string().trim().max(200).optional(),
      agentId: z.uuid().optional(),
      includeInstructions: z.boolean().optional(),
    }),
    output: z.object({ items: z.array(agent.extend({ instructions: instructions.optional() })) }),
  },
  create_agent: {
    title: "Create agent",
    description:
      "Propose a persistent agent for your owner, with your home desktop and runtime and its default model. Give it a name and standing instructions. Interactive turns only. Wait for owner approval; creation does not start work.",
    agentOnly: true,
    approval: "owner",
    readOnly: false,
    idempotent: true,
    input: z.strictObject({ requestId, name, instructions: instructions.trim().min(1) }),
    output: agent,
  },
  update_agent: {
    title: "Update agent",
    description:
      "Propose changing your own or another of your owner's agents by id from list_agents (not actorId). Only supplied fields change. Instructions replace the full text: read first and preserve unrelated rules. Interactive turns only. Wait for owner approval.",
    agentOnly: true,
    approval: "owner",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: z
      .strictObject({
        requestId,
        agentId: z.uuid(),
        name: name.optional(),
        instructions: instructions.optional(),
      })
      .refine(
        (input) => input.name !== undefined || input.instructions !== undefined,
        "Supply a new name or instructions.",
      ),
    output: agent,
  },
} as const;
