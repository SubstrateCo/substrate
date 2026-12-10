import { executeInput } from "../harness-runtime/mcp/discovery.ts";
import { z } from "zod";

/*
 * An external agent's questions and proposals are agent requests (`agent_requests`), whose origin
 * is an inbox item instead of a turn. Their result reaches the agent as an inbox item.
 */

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
  const adapted = description
    .replace(agentApprovalSentence, "")
    .replace(" APPROVAL_PENDING means nothing was removed; wait for the owner's decision.", "");
  return `${adapted} It waits for your owner: pass the inbox item you work on as itemId to execute, so the request shows in that item's thread. The call returns status approval_pending, your owner approves or declines exactly this call in Substrate, and the result arrives as an inbox item. Do not retry it.`;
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
