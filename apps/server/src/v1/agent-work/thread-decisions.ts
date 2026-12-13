import { claimThreadReply, type Database } from "@substrate/database/trusted";

import { BackgroundWorkError } from "../../shared/background-work-error";
import type { CommittedPublisher } from "../../shared/committed";
import { createWakeLoop } from "../../shared/wake-loop";
import { decideAddressee } from "./decision-gateway";
import type { Experimental_DecisionModel } from "ai";
import { Clock, Effect } from "effect";

interface Dependencies {
  db: Database;
  model: Exclude<Experimental_DecisionModel, string>;
  publish: CommittedPublisher;
}

const persist = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (cause) => new BackgroundWorkError({ cause }) });

export const resolveThreadReply = Effect.fn("resolveThreadReply")(function* ({
  db,
  model,
  publish,
}: Dependencies) {
  const now = yield* Clock.currentTimeMillis;
  const claim = yield* persist(() => claimThreadReply(db, new Date(now)));
  if (!claim) return;
  // Only inference is interruptible. Finish the lease even if the provider stalls.
  const started = yield* Clock.currentTimeMillis;
  const result = claim.packet
    ? yield* Effect.interruptible(decideAddressee(model, claim.packet))
    : null;
  const finished = yield* Clock.currentTimeMillis;
  const elapsedMs = Math.max(0, finished - started);
  const usage = result?.usage;
  const tokens = usage?.totalTokens ?? (usage?.inputTokens ?? 0) + (usage?.outputTokens ?? 0);
  const committed = yield* persist(() =>
    claim.complete(
      result?.decision === "timeout" || result?.decision === "unavailable"
        ? "unavailable"
        : (result?.target ?? null),
      new Date(finished),
      result ? { tokens, elapsedMs } : undefined,
      result && "continuation" in result ? result.continuation : false,
    ),
  );
  if (
    committed.result === "needs_mention" ||
    result?.decision === "timeout" ||
    result?.decision === "unavailable"
  ) {
    // Railway diagnostics must never include message text, candidate names or provider payloads.
    console.info("Thread routing decision", {
      messageId: claim.messageId,
      decision: result?.decision ?? "ineligible",
      disposition: committed.result,
      candidates: claim.candidateIds.length,
      elapsedMs,
    });
  }
  if (result) {
    const indices = result.target === "multiple" ? claim.packet?.named : result.target;
    committed.analytics = [
      ...(committed.analytics ?? []),
      {
        ...claim.analytics,
        event: "agent_gateway_decision",
        timestamp: new Date(finished),
        properties: {
          model: model.modelId,
          source_message_id: claim.messageId,
          source_message_ids: claim.sourceIds,
          candidate_actor_ids: claim.candidateIds,
          selected_actor_ids: claim.candidateIds.filter((_, index) =>
            Array.isArray(indices) ? indices.includes(index) : indices === index,
          ),
          disposition: committed.result,
          decision: result.decision,
          duration_ms: elapsedMs,
          input_tokens: usage?.inputTokens ?? null,
          output_tokens: usage?.outputTokens ?? null,
          total_tokens: usage?.totalTokens ?? null,
          usage_complete: usage?.inputTokens !== undefined && usage.outputTokens !== undefined,
        },
      },
    ];
  }
  yield* persist(() => publish(committed));
  return 0;
});

export const createThreadDecisions = (deps: Dependencies) =>
  createWakeLoop(resolveThreadReply(deps), {
    backstopMs: 30_000,
    reportFailure: () =>
      console.error("Thread decision failed; pending leases will be checked again."),
  });
