import type { ReceiverDemand, ReceiverDemandResult } from "./types";

/** One writer for demand changes and periodic lease renewal. */
export function createReceiverDemandWriter(
  send: (readLatest: () => ReceiverDemand[]) => Promise<ReceiverDemandResult>,
) {
  let latest: ReceiverDemand[] = [];
  let tail: Promise<void> = Promise.resolve();
  return (demand: ReceiverDemand[]): Promise<ReceiverDemandResult> => {
    latest = [...demand];
    const result = tail.then(() => send(() => latest));
    // A failed heartbeat must not poison subsequent demand updates.
    tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
}
