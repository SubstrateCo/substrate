import type { RequestProposalView } from "../agent-work/requests/request-views.ts";
import type { AgentRequestPayload, AgentRequestStatus } from "../agent-work/requests/requests.ts";
import type { AgentAvatarCode } from "../agents/avatar.ts";
import { executeInput } from "../harness-runtime/mcp/discovery.ts";
import type { AgentRequestResponse } from "../harness-runtime/requests.ts";
import type { ExternalProvider } from "./providers.ts";
import { z } from "zod";

/**
 * What an external assistant asks of its owner: a call that waits for approval, or one question
 * under its reply. Both are answered later, in the app; the result reaches the assistant as an
 * inbox item.
 */
export const externalRequestKinds = ["proposal", "question"] as const;
export type ExternalRequestKind = (typeof externalRequestKinds)[number];

/**
 * The request machine's states that an asynchronous request reaches. An assistant has no native
 * callback, so the blocking states (delivered, orphaned, undelivered) never apply.
 */
export const externalRequestStatuses = [
  "pending",
  "resolved",
  "executing",
  "executed",
  "failed",
  "cancelled",
  "expired",
] as const satisfies readonly AgentRequestStatus[];
export type ExternalRequestStatus = (typeof externalRequestStatuses)[number];

const day = 86_400_000;

export const externalRequestLimits = {
  /** Proposals one assistant may keep waiting; a new one past this fails until one is decided. */
  pendingProposals: 20,
  /** A request the owner leaves open this long no longer takes an answer. */
  ttlMs: 7 * day,
} as const;

/** What a tool call that waits for the owner returns to an external assistant. */
export const approvalPendingMessage =
  "Your owner must approve this. It shows in the thread of the item you named with itemId. Do not retry it or work around it: reply to the item that it waits for your owner's approval, and end the item. The result arrives as an approval_result inbox item.";

/**
 * The assistants' execute: the shared one, with the inbox item the call works on. A call that
 * waits for the owner shows in that item's thread, as an agent's shows in its turn's place.
 */
export const externalExecuteInput = executeInput.extend({
  itemId: z
    .uuid()
    .optional()
    .describe(
      "The inbox item you work on. Pass it with every write: a call that waits for your owner's approval shows in that item's thread, and a call that runs only for your owner's own request needs an open item from your owner.",
    ),
});

const agentApprovalSentence =
  " The call returns APPROVAL_PENDING, and the result arrives in a later turn. Do not retry it.";

/**
 * The description of a tool that waits for the owner, as an external assistant reads it: the
 * agents' sentence about turns is replaced by what an assistant gets back.
 */
export function externalApprovalDescription(description: string) {
  return `${description.replace(agentApprovalSentence, "")} It waits for your owner: pass the inbox item you work on as itemId to execute, so the request shows in that item's thread. The call returns status approval_pending, your owner approves or declines exactly this call in Substrate, and the result arrives as an inbox item. Do not retry it.`;
}

/**
 * The result of a call that waits for approval: a normal result, not an error, so that a client
 * that treats errors as failures still reads the request ID.
 */
export const approvalPendingResult = z.object({
  status: z.literal("approval_pending"),
  requestId: z.uuid(),
  message: z.string(),
});
export type ApprovalPendingResult = z.output<typeof approvalPendingResult>;

/** Where a request is shown, as its owner can see it now; the agent requests' rule. */
type ExternalRequestPlace =
  | {
      access: "visible";
      conversationId: string;
      threadId: string | null;
      conversationName: string;
      /** The assistant's message the card renders under. */
      anchorMessageId: string | null;
    }
  | { access: "hidden" }
  | { access: "none" };

interface ExternalRequestViewBase {
  /** Tells an assistant's request from an agent's in a mixed list. */
  source: "assistant";
  id: string;
  assistantId: string;
  agent: { actorId: string; name: string; avatar: AgentAvatarCode; provider: ExternalProvider };
  kind: ExternalRequestKind;
  /** Always async: the assistant does not wait for the answer. */
  mode: "async";
  status: ExternalRequestStatus;
  createdAt: string;
  resolvedAt: string | null;
  expiresAt: string | null;
}

export interface ExternalVisibleRequestView extends ExternalRequestViewBase {
  place: Exclude<ExternalRequestPlace, { access: "hidden" }>;
  payload: AgentRequestPayload;
  response: AgentRequestResponse | null;
  /** Proposals only. Null when a conversation the action names is hidden from the owner. */
  proposal: RequestProposalView | null;
}

/** A request whose conversation the owner cannot open: no payload, response or proposal. */
export interface ExternalHiddenRequestView extends ExternalRequestViewBase {
  place: { access: "hidden" };
  payload?: never;
  response?: never;
  proposal?: never;
}

export type ExternalRequestView = ExternalVisibleRequestView | ExternalHiddenRequestView;
