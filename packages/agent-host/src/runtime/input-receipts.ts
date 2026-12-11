import type {
  HostCommandBody,
  HostReceiptInput,
  InputReceipt,
} from "@substrate/contracts/agent-work/control";

import type { RuntimeContext } from "./context.ts";
import { classifyFailure } from "./failures.ts";

type Receipt = HostCommandBody<HostReceiptInput>;

/** Retry delivery evidence, never the input itself: an unknown delivery must not be duplicated. */
export function createInputReceipts(context: RuntimeContext) {
  const pending = new Map<string, Receipt>();
  const key = ({ turnId, attempt, receipt }: Receipt) =>
    `${turnId}:${attempt}:${receipt.kind}:${receipt.id}`;

  async function send(input: Receipt) {
    const id = key(input);
    try {
      await context.host.receipt(context.organizationId, input);
    } catch (error) {
      const code = classifyFailure(error).code;
      if (code !== "FORBIDDEN" && code !== "NOT_FOUND") {
        context.log("Could not report agent input delivery.");
        return;
      }
    }
    if (pending.get(id) === input) pending.delete(id);
  }

  return {
    async record(turn: TurnContext, receipt: InputReceipt) {
      const input = { turnId: turn.turnId, attempt: turn.attempt, receipt };
      pending.set(key(input), input);
      await send(input);
    },
    async flush() {
      // New receipts can arrive while a send waits; leave them for the next cycle.
      const batch = Array.from(pending.values());
      for (const input of batch) await send(input);
    },
  };
}
export type InputReceipts = ReturnType<typeof createInputReceipts>;
import type { TurnContext } from "@substrate/contracts/agent-tools";
