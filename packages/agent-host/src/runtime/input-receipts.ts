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
  const send = Effect.fnUntraced(function* (id: string, input: Receipt) {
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
    record: Effect.fnUntraced(function* ({ turnId, attempt }: TurnContext, receipt: InputReceipt) {
      const id = `${turnId}:${attempt}:${receipt.kind}:${receipt.id}`;
      const input = { turnId, attempt, receipt };
      pending.set(id, input);
      yield* send(id, input);
    }),
    flush: Effect.fnUntraced(function* () {
      // New receipts can arrive while a send waits; leave them for the next cycle.
      const batch = Array.from(pending);
      for (const [id, input] of batch) yield* send(id, input);
    }),
  };
}
export type InputReceipts = ReturnType<typeof createInputReceipts>;
