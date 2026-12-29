import { memoryText } from "../agent-work/memory";
import { harnessInstallActions, harnessInstallStateSchema } from "../harness-runtime/install";
import { harnessKinds } from "../harness-runtime/kinds";
import {
  harnessInspectionSchema,
  harnessLocalConfigurationSchema,
  harnessSkillSchema,
} from "../harness-runtime/local";
import {
  mcpConnectionSchema,
  mcpConnectionViewSchema,
  mcpConnectionTestSchema,
  mcpSecretValuesSchema,
} from "../harness-runtime/mcp/connections";
import { harnessModelCatalogSchema, harnessSignInStateSchema } from "../harness-runtime/models";
import { localQuotaSchema } from "../harness-runtime/runtime";
import {
  skillRepositorySchema,
  packageSkillNameSchema,
  skillPackagesSchema,
  skillSourcePreviewSchema,
  skillUpdateFrequencySchema,
} from "../harness-runtime/skill-packages";
import {
  deviceRun,
  deviceTranscriptEntry,
  deviceMemoryEntry,
  deviceUsageReport,
} from "./local-data";
import { z } from "zod";

export const deviceApiScope = z.strictObject({ organizationId: z.string().min(1) });
const agentScope = deviceApiScope.extend({ agentId: z.uuid() });
const harnessScope = deviceApiScope.extend({ harness: z.enum(harnessKinds) });
const cursor = z.string().max(500).optional();
const empty = z.strictObject({});
const page = <T extends z.ZodType>(entry: T) =>
  z.strictObject({ entries: z.array(entry), nextCursor: z.string().nullable() });
/** HTTP bodies and responses under the device's /v1 prefix. No native bridge values. */
export const deviceHttpV1 = {
  transcripts: {
    input: agentScope.extend({ turnId: z.uuid(), cursor }),
    output: page(deviceTranscriptEntry),
  },
  runs: { input: agentScope.extend({ turnId: z.uuid(), cursor }), output: page(deviceRun) },
  runEvents: {
    input: agentScope.extend({ turnId: z.uuid(), attempt: z.number().int().positive(), cursor }),
    output: page(deviceTranscriptEntry),
  },
  homedAgents: {
    input: deviceApiScope,
    output: z.array(z.strictObject({ userAgentId: z.uuid(), liveTurnIds: z.array(z.uuid()) })),
  },
  usage: {
    input: deviceApiScope.extend({
      days: z.union([z.literal(1), z.literal(7), z.literal(30), z.literal(90)]),
    }),
    output: deviceUsageReport,
  },
  memoryRead: { input: agentScope, output: z.array(deviceMemoryEntry) },
  memoryUpdate: {
    input: agentScope.extend({ id: z.uuid(), text: memoryText }),
    output: deviceMemoryEntry,
  },
  memoryDelete: { input: agentScope.extend({ id: z.uuid() }), output: empty },
  harnessStatus: {
    input: deviceApiScope.extend({ refresh: z.boolean().optional() }),
    output: z.array(harnessInspectionSchema),
  },
  harnessSync: { input: deviceApiScope, output: empty },
  harnessModels: {
    input: harnessScope.extend({ agentId: z.uuid().optional() }),
    output: harnessModelCatalogSchema,
  },
  harnessQuota: {
    input: harnessScope,
    output: localQuotaSchema.nullable(),
  },
  harnessInstall: {
    input: harnessScope.extend({ action: z.enum(harnessInstallActions) }),
    output: harnessInstallStateSchema,
  },
  harnessInstallRead: {
    input: deviceApiScope.extend({ jobId: z.uuid(), cursor: z.number().int().nonnegative() }),
    output: harnessInstallStateSchema,
  },
  harnessInstallCancel: { input: deviceApiScope.extend({ jobId: z.uuid() }), output: empty },
  harnessSignIn: {
    input: harnessScope.extend({ methodId: z.string().min(1).max(200) }),
    output: harnessSignInStateSchema,
  },
  harnessSignInRead: {
    input: deviceApiScope.extend({ loginId: z.uuid(), cursor: z.number().int().nonnegative() }),
    output: harnessSignInStateSchema,
  },
  harnessSignInInput: {
    input: deviceApiScope.extend({
      loginId: z.uuid(),
      text: z
        .string()
        .max(4096)
        .refine((s) => !/[\r\n\0]/.test(s)),
    }),
    output: empty,
  },
  harnessSignInCancel: { input: deviceApiScope.extend({ loginId: z.uuid() }), output: empty },
  harnessSignOut: { input: harnessScope, output: empty },
  harnessSkills: { input: agentScope, output: z.array(harnessSkillSchema) },
  harnessSkillSave: { input: agentScope.extend({ skill: harnessSkillSchema }), output: empty },
  harnessSkillDelete: { input: agentScope.extend({ skillId: z.string().min(1) }), output: empty },
  harnessConfig: { input: agentScope, output: harnessLocalConfigurationSchema },
  harnessResetDefaults: { input: agentScope, output: empty },
  harnessSkillPackages: { input: agentScope, output: skillPackagesSchema },
  harnessSkillPreview: {
    input: agentScope.extend({ source: skillRepositorySchema }),
    output: skillSourcePreviewSchema,
  },
  harnessSkillInstallPackage: {
    input: agentScope.extend({ source: skillRepositorySchema, name: packageSkillNameSchema }),
    output: empty,
  },
  harnessSkillRemovePackage: {
    input: agentScope.extend({ name: packageSkillNameSchema }),
    output: empty,
  },
  harnessSkillUpdatePackages: { input: agentScope, output: empty },
  harnessSkillUpdateFrequency: {
    input: agentScope.extend({ frequency: skillUpdateFrequencySchema }),
    output: empty,
  },
  workspaceBrowse: {
    input: deviceApiScope.extend({ path: z.string().max(4000).optional() }),
    output: z.array(z.strictObject({ name: z.string(), path: z.string(), directory: z.boolean() })),
  },
  workspaceSet: { input: agentScope.extend({ path: z.string().min(1).max(4000) }), output: empty },
  workspaceClear: { input: agentScope, output: empty },
  mcpList: { input: deviceApiScope, output: z.array(mcpConnectionViewSchema) },
  mcpSave: {
    input: deviceApiScope.extend({
      connection: mcpConnectionSchema,
      secrets: mcpSecretValuesSchema.optional(),
      discoverAuth: z.boolean().optional(),
    }),
    output: z.union([
      z.strictObject({ id: z.string(), signInRequired: z.boolean().optional() }),
      z.strictObject({ credentialsRequired: z.enum(["basic", "bearer", "catalog"]) }),
    ]),
  },
  mcpDelete: { input: deviceApiScope.extend({ id: z.string().min(1) }), output: empty },
  mcpSetAgent: {
    input: agentScope.extend({ connectionId: z.string().min(1), enabled: z.boolean() }),
    output: empty,
  },
  mcpTest: {
    input: deviceApiScope.extend({ id: z.string().min(1) }),
    output: mcpConnectionTestSchema,
  },
  mcpOAuthChallenge: {
    input: deviceApiScope.extend({ id: z.string().min(1), localCallback: z.boolean().optional() }),
    output: z.strictObject({
      challengeId: z.uuid(),
      authUrl: z.url(),
      expiresAt: z.iso.datetime(),
    }),
  },
  mcpOAuthCancel: { input: deviceApiScope.extend({ challengeId: z.uuid() }), output: empty },
  mcpOAuthComplete: {
    input: deviceApiScope.extend({
      challengeId: z.uuid(),
      code: z.string().min(1).max(8192),
      state: z.string().min(1).max(512),
      iss: z.string().max(2048).optional(),
    }),
    output: empty,
  },
  mcpSignOut: { input: deviceApiScope.extend({ id: z.string().min(1) }), output: empty },
  mcpCatalogLogos: { input: deviceApiScope, output: z.record(z.string(), z.string()) },
  mcpFavicon: {
    input: deviceApiScope.extend({ id: z.string().min(1), revision: z.number() }),
    output: mcpConnectionViewSchema.shape.icon,
  },
};
const eventBase = { version: z.literal(1), id: z.string(), organizationId: z.string() };
export const deviceEvent = z.discriminatedUnion("type", [
  z.strictObject({
    ...eventBase,
    type: z.literal("agent-work"),
    organizationId: z.string().min(1),
    agentId: z.uuid().optional(),
    turnId: z.uuid().optional(),
    kind: z.enum(["homed", "transcript", "memory", "usage", "all"]).optional(),
  }),
  z.strictObject({ ...eventBase, type: z.literal("run"), agentId: z.uuid(), run: deviceRun }),
  z.strictObject({
    ...eventBase,
    type: z.literal("transcript"),
    agentId: z.uuid(),
    turnId: z.uuid(),
    entry: deviceTranscriptEntry,
  }),
  z.strictObject({ ...eventBase, type: z.literal("harness"), harness: z.enum(harnessKinds) }),
  z.strictObject({ ...eventBase, type: z.literal("memory"), agentId: z.uuid() }),
  z.strictObject({ ...eventBase, type: z.literal("skills"), agentId: z.uuid() }),
  z.strictObject({ ...eventBase, type: z.literal("mcp") }),
  z.strictObject({ ...eventBase, type: z.literal("resync") }),
]);
export type DeviceEvent = z.infer<typeof deviceEvent>;
