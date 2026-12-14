import type { AgentRequestView } from "@substrate/contracts/agent-work";

/**
 * How a request ended, for its result: a short status in one of a few tones, and the reason or
 * the answer, which wraps on a line of its own. failed is the only error tone.
 */
export type RequestOutcomeTone =
  | "done"
  | "failed"
  | "declined"
  | "expired"
  | "answered"
  | "waiting";
export interface RequestOutcome {
  tone: RequestOutcomeTone;
  status: string;
  detail: string | null;
}

const outcome = (
  tone: RequestOutcomeTone,
  status: string,
  detail: string | null = null,
): RequestOutcome => ({ tone, status, detail });

/**
 * A proposal that can no longer run: a record it names was deleted, so the owner can only dismiss
 * it. It still needs the owner, under the wording of work to look at rather than to approve.
 */
export function requestCannotRun(request: AgentRequestView) {
  return isOpenRequest(request) && !!request.proposal?.deletedRecordIds.length;
}

export function requestOutcome(request: AgentRequestView): RequestOutcome {
  const result = request.proposal?.outcome;
  if (result?.status === "declined")
    return result.reason === "target_deleted"
      ? outcome("declined", "Dismissed · the record was deleted")
      : outcome("declined", "Declined");
  if (result?.status === "failed")
    return outcome("failed", "Failed", `Approved, but it did not run. ${result.error}`);
  if (result?.status === "executed") return outcome("done", "Approved and done");
  switch (request.status) {
    case "pending":
      return outcome("waiting", "Waiting for your answer");
    case "executing":
      return outcome("waiting", "Approved, running");
    case "expired":
      return outcome("expired", "Expired", "It ended without an answer.");
    case "cancelled":
      return outcome("declined", "Cancelled");
    case "orphaned":
      return outcome("expired", "No longer needed");
    case "undelivered":
      return outcome(
        "expired",
        "Answered too late",
        `The agent stopped waiting. ${requestAnswer(request) ?? ""}`.trim(),
      );
    case "failed":
      return outcome("failed", "Failed");
    case "executed":
      return outcome("done", "Approved and done");
    case "resolved":
    case "delivered":
      break;
  }
  return outcome("answered", "Answered", requestAnswer(request));
}

/** The owner's answer, as the result's second line. */
function requestAnswer(request: AgentRequestView) {
  const response = request.response;
  const payload = request.payload;
  if (payload?.type === "approval" && response?.type === "approval") {
    const option = payload.options.find((item) => item.id === response.optionId);
    return `Your answer: ${option?.label ?? response.optionId}`;
  }
  if (response?.type === "questions") {
    const answers = Object.values(response.answers).flat();
    return answers.length ? `Your answer: ${answers.join(", ")}` : null;
  }
  return null;
}

export function requestDeadline(request: Pick<AgentRequestView, "mode" | "kind" | "expiresAt">) {
  if ((request.mode !== "blocking" && request.kind !== "proposal") || !request.expiresAt)
    return null;
  return Date.parse(request.expiresAt);
}

export const isOpenRequest = (request: Pick<AgentRequestView, "status">) =>
  request.status === "pending";
