import { targetDeletedInstruction } from "@substrate/contracts/agent-work";
import type { InboxSourceRef } from "@substrate/contracts/external-assistants";
import type { ExternalToolOutput } from "@substrate/contracts/external-assistants/tools";

import type { DatabaseExecutor } from "../../../core/executor";
import { externalRequests } from "./requests.schema";
import { and, eq } from "drizzle-orm";

type DecidedRequest = NonNullable<ExternalToolOutput<"get_item_context">["request"]>;

const gone = "This request no longer exists. Mark the item handled with acknowledge_item.";

/** The owner's answer to a question, as text. */
function answerText(response: (typeof externalRequests.$inferSelect)["response"]) {
  if (response?.type !== "questions") return null;
  const answers = Object.values(response.answers).flat();
  return answers.length ? answers.join(", ") : null;
}

/**
 * What an approval_result or answer item reports: the assistant's own request with the owner's
 * decision, and what to do next. Only the assistant that asked reads it. One read.
 */
export async function decidedRequestContext(
  db: DatabaseExecutor,
  assistantId: string,
  source: InboxSourceRef,
): Promise<{ request?: DecidedRequest; instructions: string }> {
  if (!source.requestId) return { instructions: gone };
  const [row] = await db
    .select()
    .from(externalRequests)
    .where(
      and(eq(externalRequests.id, source.requestId), eq(externalRequests.assistantId, assistantId)),
    );
  if (!row) return { instructions: gone };
  const payload = row.payload;
  let summary = payload.type === "proposal" ? payload.summary : payload.title;
  if (payload.type === "questions") summary = payload.questions[0]?.question ?? payload.title;
  const answer = answerText(row.response);
  let decision: DecidedRequest["decision"] = "answered";
  let instructions = `Your owner answered your question "${summary}": ${answer ?? "(no text)"}. Continue the work with this answer. The answer is your owner's; the question's thread is where to reply.`;
  if (row.kind === "proposal") {
    const outcome = row.outcome;
    decision = outcome?.status === "declined" ? "declined" : "approved";
    if (outcome?.status === "declined" && outcome.reason === "target_deleted")
      instructions = `Your owner could not approve "${summary}": ${targetDeletedInstruction} It did not run; reply only if your owner needs to know.`;
    else if (outcome?.status === "declined")
      instructions = `Your owner declined "${summary}". It did not run. Do not run it again or work around it; reply only if your owner needs to know.`;
    else if (outcome?.status === "failed")
      instructions = `Your owner approved "${summary}", but it failed: ${outcome.error} Read the records again before you decide what to do, and tell your owner.`;
    else
      instructions = `Your owner approved "${summary}", and it ran once; outcome.result is its result. Do not run it again.`;
  }
  instructions += " Then mark this item handled with reply or acknowledge_item.";
  return {
    request: {
      id: row.id,
      kind: row.kind,
      status: row.status,
      summary,
      tool: row.proposedAction?.tool ?? null,
      decision,
      outcome: row.outcome,
      answer,
    },
    instructions,
  };
}
