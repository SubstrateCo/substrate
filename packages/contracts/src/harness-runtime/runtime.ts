import type { HarnessConfiguration } from "./configuration.ts";
import { harnessIdSchema, harnessKinds } from "./kinds.ts";
import type { HarnessInspection, HarnessNativeConfiguration, HarnessSkill } from "./local.ts";
import { harnessMcpServerSchema, maxHarnessMcpServers } from "./mcp/connections.ts";
import { harnessAuthAccountSchema, type HarnessModelCatalog } from "./models.ts";
import { quotaFailureSchema, quotaSnapshotSchema } from "./quota.ts";
import {
  agentRequestResponse,
  approvalRequestPayload,
  nativeRequestKinds,
  questionsRequestPayload,
} from "./requests.ts";
import {
  harnessCancellationTargetSchema,
  type HarnessSessionInspection,
} from "./session-inspection.ts";
import type { SkillPackages, SkillSourcePreview, SkillUpdateFrequency } from "./skill-packages.ts";
import { z } from "zod";

/** unattended turns run with the no-ask profile: every native permission or question is denied. */
export const turnKinds = ["interactive", "unattended"] as const;
export type TurnKind = (typeof turnKinds)[number];

export type HarnessLocalScope = Pick<
  HarnessNativeConfiguration,
  "organizationId" | "agentId" | "harness"
>;

/** What a native harness proved it supports. Anything unproven is false. */
const adapterCapabilitiesSchema = z.object({
  /** New input can join a live turn. */
  steer: z.boolean(),
  /** The harness reports when steered input was consumed. */
  steerEvidence: z.boolean(),
  /** The harness advertises an explicit compact command, not whether it auto-compacts. */
  compact: z.boolean(),
  usage: z.boolean(),
  /** A turn can run with every permission and question denied. */
  noAskProfile: z.boolean(),
  /** Interrupt reports which steered inputs were still queued. */
  interruptReceipt: z.boolean(),
});
export type AdapterCapabilities = z.infer<typeof adapterCapabilitiesSchema>;

export const modelUsageSchema = z.strictObject({
  model: z.string().trim().min(1).max(500),
  totalTokens: z.number().min(0).optional(),
  inputTokens: z.number().min(0).optional(),
  outputTokens: z.number().min(0).optional(),
  cachedInputTokens: z.number().min(0).optional(),
  cachedWriteTokens: z.number().min(0).optional(),
  reasoningTokens: z.number().min(0).optional(),
});

const usageSchema = z.object({
  model: z.string().min(1).max(500).optional(),
  /** Native per-model counts can include work absent from the aggregate counters. */
  modelUsage: z.array(modelUsageSchema).optional(),
  totalTokens: z.number().optional(),
  inputTokens: z.number().optional(),
  outputTokens: z.number().optional(),
  cachedInputTokens: z.number().optional(),
  cachedWriteTokens: z.number().optional(),
  reasoningTokens: z.number().optional(),
  contextUsed: z.number().optional(),
  contextWindow: z.number().optional(),
});
export type Usage = z.infer<typeof usageSchema>;

export const toolProgressSchema = z.enum([
  "pending",
  "in_progress",
  "paused",
  "completed",
  "failed",
  "cancelled",
]);
export type ToolProgress = z.infer<typeof toolProgressSchema>;

export const planStepStatus = z.enum(["pending", "in_progress", "completed"]);
export const harnessPlanSchema = z.object({
  id: z.string(),
  summary: z.string().optional(),
  steps: z.array(
    z.object({
      text: z.string(),
      status: planStepStatus,
    }),
  ),
});
export type HarnessPlan = z.infer<typeof harnessPlanSchema>;

/** Local inbox item IDs batched with their text into one harness input. */
export type TurnInput = Extract<HarnessCommand, { type: "turn" }>["input"];

export type TurnResult = Extract<HarnessEventBody, { type: "turn.completed" }>["result"];

export const interruptReceiptSchema = z.object({
  stillQueuedInputIds: z.array(z.string()).optional(),
});
export type InterruptReceipt = z.infer<typeof interruptReceiptSchema>;

/** The shared main agent folder, or the keeper's sibling folder. */
const harnessFolderSchema = z.union([
  z.literal("main"),
  z.strictObject({ keeper: z.literal(true) }),
]);
export type HarnessFolder = z.infer<typeof harnessFolderSchema>;

/** A native session that the host keeps open for a local agent-work session. */
export const harnessSessionRefSchema = z.object({
  /** The local agent-work session ID. */
  id: z.string(),
  organizationId: z.string(),
  agentId: z.string(),
  harness: z.enum(harnessKinds),
  nativeSessionId: z.string(),
  folder: harnessFolderSchema,
  capabilities: adapterCapabilitiesSchema,
  /** False when a new native session started instead of resuming nativeSessionId. */
  resumed: z.boolean(),
  /** How this open resolved. A fallback replaces a missing native session. */
  disposition: z.enum(["created", "resumed", "reused", "fallback"]).optional(),
});
export type HarnessSessionRef = z.infer<typeof harnessSessionRefSchema>;

const session = { organizationId: harnessIdSchema, sessionId: z.string().min(1).max(200) };
const generation = z.number().int().min(0);
const turnControl = { ...session, turnId: z.uuid(), generation: generation.optional() };
const inputId = z.string().min(1).max(200);
const text = z.string().min(1).max(1_000_000);
export const commandSchema = z.discriminatedUnion("type", [
  z
    .strictObject({
      type: z.literal("open"),
      ...session,
      /** Replace any matching session even when its epoch has not changed. */
      fresh: z.literal(true).optional(),
      agentId: harnessIdSchema,
      folder: harnessFolderSchema,
      nativeSessionId: z.string().min(1).max(500).optional(),
      epoch: z.number().int().min(0),
      requireResume: z.boolean().optional(),
      /** Explicit ACP v2 history replay. Requires nativeSessionId and never starts a new session. */
      replayFrom: z.literal("start").optional(),
      prefix: z.string().max(100_000),
      /**
       * An absolute folder the session works in instead of its own folder. The session's folder
       * still holds its instructions and skills and joins the session as an extra root.
       */
      workspace: z.string().min(1).max(4096).optional(),
      /** The MCP connections the agent uses, passed to the harness at session setup. */
      mcpServers: z.array(harnessMcpServerSchema).max(maxHarnessMcpServers),
    })
    .refine(
      (open) => !open.fresh || !(open.nativeSessionId || open.requireResume || open.replayFrom),
    )
    .refine((open) => !open.replayFrom || Boolean(open.nativeSessionId)),
  z.strictObject({
    type: z.literal("turn"),
    ...session,
    turnId: z.uuid(),
    generation,
    mode: z.enum(turnKinds),
    input: z.strictObject({
      inputIds: z.array(inputId).min(1).max(64),
      text,
      /** Reuse only when retransmitting the same submission after an uncertain result. */
      submissionId: z.string().min(1).max(255).optional(),
      /** Allow a bounded wait for delegated work to resume the foreground. */
      awaitFollowUp: z.boolean().optional(),
    }),
    /** The host's binding for this turn's tool calls. The tool provider validates it. */
    context: z.json(),
  }),
  z.strictObject({
    type: z.literal("steer"),
    ...turnControl,
    inputId,
    text,
    submissionId: z.string().min(1).max(255).optional(),
  }),
  z.strictObject({ type: z.literal("interrupt"), ...turnControl }),
  z.strictObject({
    type: z.literal("respond"),
    ...session,
    requestId: z.string().min(1).max(500),
    response: agentRequestResponse
      .nullable()
      .refine((value) => JSON.stringify(value).length <= 100000),
  }),
  z.strictObject({ type: z.literal("compact"), ...session }),
  z.strictObject({ type: z.literal("inspect-session"), ...session }),
  z.strictObject({
    type: z.literal("cancel-work"),
    ...turnControl,
    target: harnessCancellationTargetSchema,
  }),
  z.strictObject({ type: z.literal("close"), ...session }),
]);
export type HarnessCommand = z.infer<typeof commandSchema>;

/** turn and steer acknowledge at once; their outcome arrives as events. */
interface HarnessCommandResults {
  open: HarnessSessionRef;
  turn: void;
  steer: void;
  interrupt: InterruptReceipt;
  respond: void;
  compact: void;
  "inspect-session": HarnessSessionInspection;
  "cancel-work": void;
  close: void;
}
export type HarnessCommandResult<C extends HarnessCommand = HarnessCommand> =
  HarnessCommandResults[C["type"]];

const harnessEventBodySchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("turn.started") }),
  z.object({
    type: z.literal("turn.completed"),
    result: z.object({
      status: z.enum(["completed", "interrupted", "failed"]),
      error: z.string().optional(),
      quotaFailure: quotaFailureSchema.optional(),
      /** Why the agent ended a failed turn early, when it said so. */
      stopReason: z.enum(["refusal", "max_tokens", "max_turn_requests"]).optional(),
      consumedInputIds: z.array(z.string()).optional(),
      usage: usageSchema.optional(),
    }),
  }),
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({
    type: z.literal("item.started"),
    itemId: z.string(),
    itemType: z.string(),
    title: z.string(),
    /** The item is one call of a tool the host provides, not a native tool. */
    hostTool: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("item.completed"),
    itemId: z.string(),
    status: z.enum(["completed", "failed", "cancelled"]),
  }),
  z.object({
    type: z.literal("item.updated"),
    itemId: z.string(),
    title: z.string(),
    itemType: z.string(),
    status: toolProgressSchema.optional(),
    summary: z.string().nullable().optional(),
  }),
  z.object({ type: z.literal("plan.updated"), plan: harnessPlanSchema }),
  z.object({
    type: z.literal("request.opened"),
    requestId: z.string(),
    kind: z.enum(nativeRequestKinds),
    payload: z.discriminatedUnion("type", [
      approvalRequestPayload,
      questionsRequestPayload,
      z.strictObject({ type: z.literal("unsupported"), reason: z.enum(["secret", "unsupported"]) }),
    ]),
  }),
  /** The native agent withdrew an open request, or it timed out, before the host answered. */
  z.object({ type: z.literal("request.closed"), requestId: z.string() }),
  z.object({ type: z.literal("input.consumed"), inputId: z.string() }),
  z.object({ type: z.literal("usage.updated"), usage: usageSchema }),
  z.object({
    type: z.literal("quota.updated"),
    connectionId: z.uuid(),
    snapshot: quotaSnapshotSchema.nullable(),
  }),
  z.object({
    type: z.literal("compaction"),
    compactionId: z.string(),
    /** ACP statuses are extensible; preserve unknown values instead of guessing. */
    status: z.string(),
    error: z.string().nullable().optional(),
  }),
  z.object({ type: z.literal("error"), code: z.string(), message: z.string() }),
  /** Information the native agent shows its user, such as a model fallback. */
  z.object({
    type: z.literal("notice"),
    severity: z.enum(["info", "warning", "error"]),
    message: z.string(),
  }),
  z.object({
    type: z.literal("session.closed"),
    reason: z.enum(["idle", "closed", "worker_exited", "native_exited", "configuration"]),
  }),
]);
export type HarnessEventBody = z.infer<typeof harnessEventBodySchema>;
export const harnessEventSchema = z.intersection(
  z.object({
    sessionId: z.string(),
    organizationId: z.string(),
    turnId: z.string().nullable(),
    generation: z.number().int().min(0).nullable(),
    timestamp: z.number(),
  }),
  harnessEventBodySchema,
);
export type HarnessEvent = z.infer<typeof harnessEventSchema>;

/** Current sign-in details stay on the desktop, outside quota.updated events. */
export const localQuotaSchema = quotaSnapshotSchema.extend({
  accounts: z.array(harnessAuthAccountSchema).max(100).optional(),
});
export type LocalQuota = z.infer<typeof localQuotaSchema>;

export interface HarnessHost {
  listModels(
    scope: Omit<HarnessLocalScope, "agentId"> & { agentId?: string },
  ): Promise<HarnessModelCatalog>;
  readQuota(scope: Omit<HarnessLocalScope, "agentId">): Promise<LocalQuota | null>;
  configure(configuration: HarnessConfiguration): Promise<void>;
  /** Skills in the agent folder. MCP servers live in Substrate's local storage, not here. */
  scanConfiguration(scope: HarnessLocalScope): Promise<HarnessNativeConfiguration>;
  scanSkillPackages(scope: HarnessLocalScope): Promise<SkillPackages>;
  previewSkillSource(input: HarnessLocalScope & { source: string }): Promise<SkillSourcePreview>;
  installSkillPackage(input: HarnessLocalScope & { source: string; name: string }): Promise<void>;
  removeSkillPackage(input: HarnessLocalScope & { name: string }): Promise<void>;
  updateSkillPackages(input: HarnessLocalScope & { scheduled: boolean }): Promise<void>;
  setSkillUpdateFrequency(
    input: HarnessLocalScope & { frequency: SkillUpdateFrequency },
  ): Promise<void>;
  saveSkill(input: HarnessLocalScope & { skill: HarnessSkill }): Promise<void>;
  deleteSkill(input: HarnessLocalScope & { id: string }): Promise<void>;
  /** Overwrites the Substrate default instructions and skill files. Other files stay. */
  resetDefaults(scope: HarnessLocalScope): Promise<void>;
  /** Current snapshots; absent entries are still checking. Refresh discards cached probes. */
  inspect(input?: { refresh?: boolean }): Promise<HarnessInspection[]>;
  execute<C extends HarnessCommand>(command: C): Promise<HarnessCommandResult<C>>;
  subscribe(listener: (event: HarnessEvent) => void): () => void;
  dispose(): Promise<void>;
}
