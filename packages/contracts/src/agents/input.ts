import { harnessKinds } from "../harness-runtime/kinds.ts";
import { agentAvatarCode } from "./avatar.ts";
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
/** Null allows unlimited parallel sessions. */
export const agentMaxConcurrentTurns = z.int32().positive().nullable();
const count = z.int32().positive().nullable();
export const executionLimits = z
  .strictObject({
    starts: count,
    tools: count,
    minutes: z.int().positive().max(35_791).nullable(),
    proposals: count,
    reviewedProposals: count,
  })
  .refine(
    ({ proposals, reviewedProposals }) =>
      reviewedProposals === null || (proposals !== null && reviewedProposals >= proposals),
    {
      path: ["reviewedProposals"],
      message: "The total after approvals must be at least the initial limit.",
    },
  );
export type ExecutionLimits = z.infer<typeof executionLimits>;
export const defaultExecutionLimits = {
  starts: 24,
  tools: 128,
  minutes: 60,
  proposals: 4,
  reviewedProposals: 8,
} satisfies ExecutionLimits;
/** Optional apps whose Substrate skill and tools an agent can go without. */
export const agentOptionalAppIds = ["tasks", "tables"] as const;
export type AgentOptionalAppId = (typeof agentOptionalAppIds)[number];
export const agentDisabledApps = z
  .array(z.enum(agentOptionalAppIds))
  .max(agentOptionalAppIds.length)
  .refine((apps) => new Set(apps).size === apps.length, "Apps must be unique.");
/** A harness agent's model or memory model; without one, its harness's default. */
export const agentModel = z.string().trim().min(1).max(500);
/** A new harness agent. `updateAgentInput` changes an agent of either kind. */
export const saveAgentInput = z.strictObject({
  homeDeviceId: id.optional(),
  name: agentName,
  instructions: agentInstructions,
  harness: z.enum(harnessKinds),
  model: agentModel.optional(),
  memoryModel: agentModel.optional(),
  maxConcurrentTurns: agentMaxConcurrentTurns.default(3),
  executionLimits: executionLimits.optional(),
  enabled: z.boolean(),
  isDefault: z.boolean().optional(),
  /** Apps whose Substrate skill and tools the agent does not get, even when they are enabled. */
  disabledApps: agentDisabledApps.default([]),
  /** Adds Substrate's workspace guide before the agent's own instructions. */
  substrateGuide: z.boolean().default(true),
});
export const deleteAgentInput = z.strictObject({ id });
export const setAgentHomeInput = z.strictObject({ id, deviceId: id.optional() });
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
/** The fields every agent has, of either kind. */
export const agentCommonFields = {
  id: z.string(),
  organizationId: z.string(),
  name: z.string(),
  instructions: z.string(),
  enabled: z.boolean(),
  disabledApps: z.array(z.enum(agentOptionalAppIds)),
  avatar: agentAvatarCode,
};
/** A harness agent: the owner's home desktop runs it in turns. */
export const harnessAgentConfiguration = z.object({
  ...agentCommonFields,
  kind: z.literal("harness"),
  harness: z.enum(harnessKinds),
  model: z.string().optional(),
  memoryModel: z.string().optional(),
  maxConcurrentTurns: agentMaxConcurrentTurns,
  executionLimits,
  isDefault: z.boolean(),
  substrateGuide: z.boolean(),
});
/** A harness agent's configuration. `AgentView` is an agent of either kind. */
export type AgentConfiguration = z.infer<typeof harnessAgentConfiguration>;
const agentRunSettings = z.object({
  agentId: z.string(),
  homeDevice: z
    .object({
      id: z.string(),
      name: z.string(),
      online: z.boolean(),
      current: z.boolean(),
      backgroundPaused: z.boolean(),
      oneTaskAtATime: z.boolean(),
    })
    .nullable(),
  proactiveEnabled: z.boolean(),
});
export type AgentRunSettings = z.infer<typeof agentRunSettings>;
export { agentRunSettings };
