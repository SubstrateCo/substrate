import { bridgeOutput, type BridgeAPI } from "../desktop/ipc.ts";
import { harnessIdSchema } from "../harness-runtime/ids.ts";
import { harnessInstallActions, type HarnessInstallState } from "../harness-runtime/install.ts";
import { harnessKinds } from "../harness-runtime/kinds.ts";
import { harnessSkillSchema } from "../harness-runtime/local.ts";
import type { HarnessInspection, HarnessLocalConfiguration } from "../harness-runtime/local.ts";
import {
  mcpConnectionIdSchema,
  mcpConnectionTestSchema,
  mcpConnectionViewSchema,
  mcpSecretValuesSchema,
} from "../harness-runtime/mcp/connections.ts";
import type { HarnessModelCatalog, HarnessSignInState } from "../harness-runtime/models.ts";
import {
  skillRepositorySchema,
  packageSkillNameSchema,
  skillUpdateFrequencySchema,
  skillPackagesSchema,
  skillSourcePreviewSchema,
} from "../harness-runtime/skill-packages.ts";
import { z } from "zod";

export const channel = "substrate:harness";
export const authChangeChannel = "substrate:harness:auth-change";
/** Local invalidation hint only. Never carries account details or credentials. */
export interface HarnessAuthChange {
  organizationId: string;
  harness: (typeof harnessKinds)[number];
}
export const skillsChangeChannel = "substrate:harness:skills-change";
/**
 * Local invalidation hint: an agent's skill files or skill packages may have changed, through a
 * skill method or a scheduled skill update. Refresh that agent's skill views.
 */
export interface HarnessSkillsChange {
  organizationId: string;
  agentId: string;
}
const id = harnessIdSchema;
const harness = z.enum(harnessKinds);
export const rendererLocalSchemas = {
  listModels: z.strictObject({ harness, agentId: id.optional() }),
  scanConfiguration: z.strictObject({ harness, agentId: id }),
  scanSkillPackages: z.strictObject({ harness, agentId: id }),
  previewSkillSource: z.strictObject({ harness, agentId: id, source: skillRepositorySchema }),
  installSkillPackage: z.strictObject({
    harness,
    agentId: id,
    source: skillRepositorySchema,
    name: packageSkillNameSchema,
  }),
  removeSkillPackage: z.strictObject({ harness, agentId: id, name: packageSkillNameSchema }),
  updateSkillPackages: z.strictObject({
    harness,
    agentId: id,
    scheduled: z.boolean().default(false),
  }),
  setSkillUpdateFrequency: z.strictObject({
    harness,
    agentId: id,
    frequency: skillUpdateFrequencySchema,
  }),
  saveSkill: harnessSkillSchema.extend({ harness, agentId: id, id: id.optional() }),
  deleteSkill: z.strictObject({ harness, agentId: id, id }),
  resetDefaults: z.strictObject({ harness, agentId: id }),
  prepareMarketplace: z.strictObject({ agentId: id }),
  /** Main asks the owner for a folder in a native dialog. The renderer never sends a path. */
  chooseWorkspace: z.strictObject({ agentId: id }),
  clearWorkspace: z.strictObject({ agentId: id }),
};
const loginId = z.uuid();
/**
 * Sign-in to a native agent. Credentials stay in the agent's own store; Substrate only starts the
 * agent's advertised method and relays a terminal login's output and input lines.
 */
export const rendererSignInSchemas = {
  signIn: z.strictObject({ harness, methodId: z.string().min(1).max(200) }),
  readSignIn: z.strictObject({
    loginId,
    cursor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  }),
  sendSignInInput: z.strictObject({
    loginId,
    text: z
      .string()
      .max(4096)
      .refine((value) => !/[\r\n\0]/.test(value)),
  }),
  cancelSignIn: z.strictObject({ loginId }),
  signOut: z.strictObject({ harness }),
};
const jobId = z.uuid();
/**
 * Installs and updates of harness CLIs on this desktop. The renderer names only the harness and
 * the action: the runtime chooses the vendor command, and the renderer shows it to the owner first.
 */
export const rendererInstallSchemas = {
  installHarness: z.strictObject({ harness, action: z.enum(harnessInstallActions) }),
  readInstall: z.strictObject({
    jobId,
    cursor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  }),
  cancelInstall: z.strictObject({ jobId }),
};
const connectionId = mcpConnectionIdSchema;
/**
 * MCP connections on this desktop. Main checks every field again; a new connection without an ID
 * gets one from its name. Secret values travel only from the renderer to main, once, and are
 * never sent back.
 */
export const rendererMcpSchemas = {
  list: z.strictObject({}),
  save: z.strictObject({
    connection: z.looseObject({ id: connectionId.optional(), name: z.string() }),
    secrets: mcpSecretValuesSchema.optional(),
    /** Also give the new connection to this agent. */
    agentId: id.optional(),
  }),
  delete: z.strictObject({ id: connectionId }),
  setAgent: z.strictObject({ agentId: id, connectionId, enabled: z.boolean() }),
  test: z.strictObject({ id: connectionId }),
  /** Opens the provider's sign-in page in the browser and waits until it returns. */
  signIn: z.strictObject({ id: connectionId }),
  cancelSignIn: z.strictObject({ id: connectionId }),
  signOut: z.strictObject({ id: connectionId }),
  /** The catalog's logos as data URIs, by catalog ID. Main downloads them. */
  catalogLogos: z.strictObject({}),
};
export const methods = {
  status: {
    input: z.undefined(),
    output: bridgeOutput<{
      connected: boolean;
      organizationId?: string;
      harnesses?: HarnessInspection[];
    }>(),
  },
  synchronize: {
    input: z.undefined(),
    output: z.object({ connected: z.literal(true), organizationId: z.string() }),
  },
  disconnect: { input: z.undefined() },
  listModels: {
    input: rendererLocalSchemas.listModels,
    output: bridgeOutput<HarnessModelCatalog>(),
  },
  scanConfiguration: {
    input: rendererLocalSchemas.scanConfiguration,
    output: bridgeOutput<HarnessLocalConfiguration>(),
  },
  scanSkillPackages: { input: rendererLocalSchemas.scanSkillPackages, output: skillPackagesSchema },
  previewSkillSource: {
    input: rendererLocalSchemas.previewSkillSource,
    output: skillSourcePreviewSchema,
  },
  installSkillPackage: { input: rendererLocalSchemas.installSkillPackage },
  removeSkillPackage: { input: rendererLocalSchemas.removeSkillPackage },
  updateSkillPackages: { input: rendererLocalSchemas.updateSkillPackages },
  setSkillUpdateFrequency: { input: rendererLocalSchemas.setSkillUpdateFrequency },
  saveSkill: { input: rendererLocalSchemas.saveSkill },
  deleteSkill: { input: rendererLocalSchemas.deleteSkill },
  resetDefaults: { input: rendererLocalSchemas.resetDefaults },
  prepareMarketplace: { input: rendererLocalSchemas.prepareMarketplace },
  "mcp.list": { input: rendererMcpSchemas.list, output: z.array(mcpConnectionViewSchema) },
  "mcp.save": { input: rendererMcpSchemas.save, output: z.object({ id: connectionId }) },
  "mcp.delete": { input: rendererMcpSchemas.delete },
  "mcp.setAgent": { input: rendererMcpSchemas.setAgent },
  "mcp.test": { input: rendererMcpSchemas.test, output: mcpConnectionTestSchema },
  "mcp.signIn": { input: rendererMcpSchemas.signIn },
  "mcp.cancelSignIn": { input: rendererMcpSchemas.cancelSignIn },
  "mcp.signOut": { input: rendererMcpSchemas.signOut },
  "mcp.catalogLogos": {
    input: rendererMcpSchemas.catalogLogos,
    output: z.record(z.string(), z.string()),
  },
  chooseWorkspace: { input: rendererLocalSchemas.chooseWorkspace },
  clearWorkspace: { input: rendererLocalSchemas.clearWorkspace },
  signIn: { input: rendererSignInSchemas.signIn, output: bridgeOutput<HarnessSignInState>() },
  readSignIn: {
    input: rendererSignInSchemas.readSignIn,
    output: bridgeOutput<HarnessSignInState>(),
  },
  sendSignInInput: { input: rendererSignInSchemas.sendSignInInput },
  cancelSignIn: { input: rendererSignInSchemas.cancelSignIn },
  signOut: { input: rendererSignInSchemas.signOut },
  installHarness: {
    input: rendererInstallSchemas.installHarness,
    output: bridgeOutput<HarnessInstallState>(),
  },
  readInstall: {
    input: rendererInstallSchemas.readInstall,
    output: bridgeOutput<HarnessInstallState>(),
  },
  cancelInstall: { input: rendererInstallSchemas.cancelInstall },
};
export type HarnessAPI = BridgeAPI<typeof methods> & {
  onAuthChange(callback: (change: HarnessAuthChange) => void): () => void;
  onSkillsChange(callback: (change: HarnessSkillsChange) => void): () => void;
};
export type LocalHarnessMethod = keyof typeof rendererLocalSchemas;
// SAFETY: schema keys are the nonempty allowlist of renderer-local operations.
export const localHarnessMethods = Object.keys(rendererLocalSchemas) as [
  LocalHarnessMethod,
  ...LocalHarnessMethod[],
];
export type SignInHarnessMethod = keyof typeof rendererSignInSchemas;
// SAFETY: schema keys are the nonempty allowlist of renderer sign-in operations.
export const signInHarnessMethods = Object.keys(rendererSignInSchemas) as [
  SignInHarnessMethod,
  ...SignInHarnessMethod[],
];
export type InstallHarnessMethod = keyof typeof rendererInstallSchemas;
// SAFETY: schema keys are the nonempty allowlist of renderer install operations.
export const installHarnessMethods = Object.keys(rendererInstallSchemas) as [
  InstallHarnessMethod,
  ...InstallHarnessMethod[],
];
// SAFETY: the array holds exactly these literals; a tuple type allows only one rest element.
export const harnessMethods = [
  "status",
  "synchronize",
  ...localHarnessMethods,
  ...signInHarnessMethods,
  ...installHarnessMethods,
] as [
  "status",
  "synchronize",
  ...(LocalHarnessMethod | SignInHarnessMethod | InstallHarnessMethod)[],
];
export type HarnessMethod = (typeof harnessMethods)[number];
