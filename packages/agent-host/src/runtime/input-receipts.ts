import type { TurnContext } from "@substrate/contracts/agent-tools";
import type {
  HostCommandBody,
  HostReceiptInput,
  InputReceipt,
} from "@substrate/contracts/agent-work/control";

import type { RuntimeContext } from "./context.ts";
import { classifyFailure } from "./failures.ts";
import { runtimeCall } from "./work.ts";
import { Effect, Result } from "effect";

type Receipt = HostCommandBody<HostReceiptInput>;

/** Retry delivery evidence, never the input itself: an unknown delivery must not be duplicated. */
export function createInputReceipts(context: RuntimeContext) {
  const pending = new Map<string, Receipt>();
  const key = ({ turnId, attempt, receipt }: Receipt) =>
    `${turnId}:${attempt}:${receipt.kind}:${receipt.id}`;

  const send = Effect.fnUntraced(function* (input: Receipt) {
    const id = key(input);
    const result = yield* Effect.result(
      runtimeCall(() => context.host.receipt(context.organizationId, input)),
    );
    if (Result.isFailure(result)) {
      const code = classifyFailure(result.failure).code;
      if (code !== "FORBIDDEN" && code !== "NOT_FOUND") {
        context.log("Could not report agent input delivery.");
        return;
      }
    }
    if (pending.get(id) === input) pending.delete(id);
  });

  return {
    record: Effect.fnUntraced(function* (turn: TurnContext, receipt: InputReceipt) {
      const input = { turnId: turn.turnId, attempt: turn.attempt, receipt };
      pending.set(key(input), input);
      yield* send(input);
    }),
    flush: Effect.fnUntraced(function* () {
      // New receipts can arrive while a send waits; leave them for the next cycle.
      const batch = Array.from(pending.values());
      for (const input of batch) yield* send(input);
    }),
  };
}
export type InputReceipts = ReturnType<typeof createInputReceipts>;
