import { harnessIdSchema } from "./ids.ts";
import { harnessKinds } from "./kinds.ts";
import { harnessMcpServerSchema, maxHarnessMcpServers } from "./mcp-connections.ts";
import { z } from "zod";

const name = z.string().trim().min(1).max(200);
export const harnessSkillSchema = z.strictObject({
  id: harnessIdSchema,
  name,
  description: z.string().max(2000),
  content: z.string().max(100000),
});
/** What the harness host reads from an agent folder. */
export const harnessNativeConfigurationSchema = z.object({
  organizationId: z.string(),
  agentId: z.string(),
  harness: z.enum(harnessKinds),
  skills: z.array(harnessSkillSchema.strip()),
});
/**
 * The agent folder's skills, plus the MCP connections the agent uses and its working folder from
 * Substrate's local storage. A null workspace: sessions work in the agent folder.
 */
export const harnessLocalConfigurationSchema = harnessNativeConfigurationSchema.extend({
  mcpServers: z.array(harnessMcpServerSchema).max(maxHarnessMcpServers),
  workspace: z.string().nullable(),
});
export const harnessInspectionSchema = z.object({
  harness: z.enum(harnessKinds),
  available: z.boolean(),
  version: z.string().optional(),
});
export type HarnessSkill = z.infer<typeof harnessSkillSchema>;
export type HarnessNativeConfiguration = z.infer<typeof harnessNativeConfigurationSchema>;
export type HarnessLocalConfiguration = z.infer<typeof harnessLocalConfigurationSchema>;
export type HarnessInspection = z.infer<typeof harnessInspectionSchema>;
