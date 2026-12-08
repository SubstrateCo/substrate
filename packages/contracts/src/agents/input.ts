import { harnessKinds } from "../harness-runtime/kinds.ts";
import { agentAvatarCode } from "./avatar.ts";
import { agentTriggerKinds } from "./triggers.ts";
import { z } from "zod";

const id = z.uuid();
/** The limits of the fields every agent has, of either kind. */
export const agentLimits = { nameLength: 200, instructionsLength: 100_000 } as const;
export const agentName = z.string().trim().min(1).max(agentLimits.nameLength);
export const agentInstructions = z.string().max(agentLimits.instructionsLength);
/**
 * harness: the owner's home desktop runs the agent in a local harness, in turns. external: a
 * hosted assistant of another provider that connects over MCP and works on inbox items.
 */
export const agentKinds = ["harness", "external"] as const;
export type AgentKind = (typeof agentKinds)[number];
/** Optional apps whose Substrate skill and tools an agent can go without. */
export const agentOptionalAppIds = ["tasks", "crm"] as const;
export type AgentOptionalAppId = (typeof agentOptionalAppIds)[number];
export const agentDisabledApps = z
  .array(z.enum(agentOptionalAppIds))
  .max(agentOptionalAppIds.length)
  .refine((apps) => new Set(apps).size === apps.length, "Apps must be unique.");
export const saveAgentInput = z.strictObject({
  id: id.optional(),
  name: agentName,
  instructions: agentInstructions,
  harness: z.enum(harnessKinds),
  model: z.string().trim().min(1).max(500).optional(),
  memoryModel: z.string().trim().min(1).max(500).optional(),
  maxConcurrentTurns: z.number().int().min(1).max(3).default(3),
  enabled: z.boolean(),
  /** Apps whose Substrate skill and tools the agent does not get, even when they are enabled. */
  disabledApps: agentDisabledApps.default([]),
  /** Adds Substrate's workspace guide before the agent's own instructions. */
  substrateGuide: z.boolean().default(true),
});
export const deleteAgentInput = z.strictObject({ id });
export const saveSkillInput = z.strictObject({
  id: id.optional(),
  name: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase words separated by hyphens."),
  description: z.string().max(2000),
  content: z.string().max(100000),
});
export type SaveAgentInput = z.input<typeof saveAgentInput>;
/** Validated agent fields, as the route passes them to the repository. */
export type SaveAgentValues = z.output<typeof saveAgentInput>;
export type SaveSkillInput = z.input<typeof saveSkillInput>;
/** The active organization's agents, or with `allOrganizations` every agent of the owner. */
export const listAgentsInput = z.strictObject({ allOrganizations: z.boolean().optional() });
export type ListAgentsInput = z.output<typeof listAgentsInput>;
const agentConfiguration = z.object({
  id: z.string(),
  organizationId: z.string(),
  name: z.string(),
  instructions: z.string(),
  harness: z.enum(harnessKinds),
  model: z.string().optional(),
  memoryModel: z.string().optional(),
  maxConcurrentTurns: z.number().int().min(1).max(3),
  enabled: z.boolean(),
  disabledApps: z.array(z.enum(agentOptionalAppIds)),
  substrateGuide: z.boolean(),
  avatar: agentAvatarCode,
});
export type AgentConfiguration = z.infer<typeof agentConfiguration>;
const agentRunSettings = z.object({
  agentId: z.string(),
  homeDevice: z
    .object({ id: z.string(), name: z.string(), online: z.boolean(), current: z.boolean() })
    .nullable(),
  triggers: z.array(z.object({ kind: z.enum(agentTriggerKinds), enabled: z.boolean() })),
});
export type AgentRunSettings = z.infer<typeof agentRunSettings>;
export const agentCatalogSchema = z.object({
  agents: z.array(agentConfiguration),
  /** The workspace of each listed agent, by name. A host shows it in its agents' MCP server. */
  organizations: z.array(z.object({ id: z.string(), name: z.string() })).default([]),
  runSettings: z.array(agentRunSettings),
});
export type AgentCatalog = z.infer<typeof agentCatalogSchema>;
