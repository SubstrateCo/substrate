import { executionLimits, saveAgentInput } from "../../agents/input.ts";
import { canonicalJson } from "../../json.ts";
import { storedConversationKind } from "../../messaging/input.ts";
import { entityTypes } from "../../records/registry.ts";
import { utcTimestamp } from "../../timestamps.ts";
import { z } from "zod";

const id = z.uuid();
export type ProposalDecision = "approve" | "decline";

/**
 * A tool call that waits for the owner. The server stores it when an agent calls a tool that
 * needs approval: a deletion. Approval runs exactly this call, as
 * the agent. input is the tool's parsed input without requestId; the server parses it again with
 * the tool's own schema before it runs.
 */
export const proposalAction = z.strictObject({
  tool: z.string().min(1).max(100),
  input: z.record(z.string(), z.json()),
  /** Server-resolved settings or the before image, bound to the owner's approval. */
  agentReview: z
    .discriminatedUnion("kind", [
      z.strictObject({
        kind: z.literal("create"),
        homeDeviceId: id,
        deviceName: z.string(),
        harness: saveAgentInput.shape.harness,
        disabledApps: saveAgentInput.shape.disabledApps,
        maxConcurrentTurns: z.int().positive(),
        executionLimits,
      }),
      z.strictObject({
        kind: z.literal("update"),
        name: z.string(),
        instructions: z.string(),
      }),
    ])
    .optional(),
});
export type ProposalAction = z.output<typeof proposalAction>;

const version = utcTimestamp;

/**
 * The state of the records the call names, when it was proposed. Approval runs the call only
 * while they still match, so the owner approves what the agent saw. entities holds each named
 * task, project or customer record and its last change; conversations holds each named conversation
 * and its audience revision. For referenced messages, bind the thread, conversation and last
 * edit, including the source message shown as evidence. Server-only; never sent to views.
 */
export const proposalTargetBasis = z.strictObject({
  sourceRevision: z.number().int().positive().optional(),
  sourceMessageId: id.optional(),
  attachmentReaders: z.array(id).optional(),
  shareGrants: z.record(id, z.string()).optional(),
  watchRevisions: z.record(id, z.int().positive()).optional(),
  entities: z.record(id, version),
  conversations: z.record(
    id,
    z.strictObject({
      kind: storedConversationKind,
      private: z.boolean(),
      version: z.int().nonnegative(),
    }),
  ),
  messages: z.record(id, id.nullable()).optional(),
  messageConversations: z.record(id, id).optional(),
  messageEdits: z.record(id, version.nullable()).optional(),
});
export type ProposalTargetBasis = z.infer<typeof proposalTargetBasis>;

export const staleProposalError =
  "The target changed after this was proposed. Ask the agent to try again.";

/**
 * What the approved call did. record links forward to the record it created or changed; a
 * deleted record has nothing to open, so its receipt only names it. done is a call whose result
 * names no single record.
 */
const proposalReceipt = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("message"),
    id,
    conversationId: id,
    threadId: id.nullable(),
  }),
  z.strictObject({
    kind: z.literal("record"),
    entityType: z.enum(entityTypes),
    entityId: id,
    deleted: z.literal(true).optional(),
  }),
  z.strictObject({ kind: z.literal("done"), tool: z.string() }),
]);

/**
 * Why the owner declined, when it was not their choice. target_deleted: a record the proposal
 * named was deleted before the owner decided, so the owner could only dismiss it.
 */
export const proposalDeclineReason = z.enum(["target_deleted"]);
export type ProposalDeclineReason = z.infer<typeof proposalDeclineReason>;

/** What the proposer is told when a record its proposal named was deleted before the decision. */
export const targetDeletedInstruction =
  "The record was deleted before your owner decided. Do not propose this again.";

/** What happened after the owner decided. */
export const proposalOutcome = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("declined"), reason: proposalDeclineReason.optional() }),
  z.strictObject({
    status: z.literal("executed"),
    receipt: proposalReceipt,
    /**
     * The tool's own output, as the call would have returned it. The home desktop gives it to
     * the agent when the owner approves while the call still waits.
     */
    result: z.json().optional(),
  }),
  z.strictObject({ status: z.literal("failed"), error: z.string().max(2000) }),
]);
export type ProposalOutcome = z.infer<typeof proposalOutcome>;

/** The error code a tool call returns when it waits for the owner's approval. */
export const approvalPendingCode = "APPROVAL_PENDING";

/** Hex SHA-256 of the canonical JSON of a parsed action. Stored as agent_requests.action_hash. */
export async function proposalActionHash(action: ProposalAction) {
  const bytes = new TextEncoder().encode(canonicalJson(action));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
