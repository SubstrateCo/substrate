import {
  claimWakes,
  finishWake,
  loadWake,
  wakeRetryDelayMs,
} from "@substrate/database/external-assistants";
import type { Database } from "@substrate/database/trusted";

import type { CommittedPublisher } from "../../../shared/committed";
import type { SecretBox } from "../../../shared/secret-box";
import { createWorkerLoop, systemTimers, type Timers } from "../../../shared/wake-loop";
import { wakeRequest } from "./request";
import type { SendWake } from "./sender";
import { WakeWorker } from "./worker";

/** Finds wakes whose trigger a crash or another instance lost, and attempts a crash left claimed. */
const wakeBackstopMs = 5 * 60_000;

/**
 * The wake worker: it runs when a commit queued wakes (`Committed.wakes`), at the retry time of a
 * failed wake, and at the latest every 5 minutes. No poll: an idle server reads nothing between
 * backstops but one claim.
 */
export function createWakeDelivery(deps: {
  db: Database;
  publish: CommittedPublisher;
  box: SecretBox;
  send: SendWake;
  apiURL: string;
  timers?: Timers;
}) {
  const { db, timers = systemTimers } = deps;
  // Set when a run stopped at its batch limit with wakes still claimed: more may wait.
  let backlog = false;
  const worker = new WakeWorker({
    async claim() {
      backlog = false;
      const claimed = await claimWakes(db);
      backlog = claimed.length > 0;
      return claimed;
    },
    load: (claimed) => loadWake(db, claimed),
    build: async (claimed, wake) =>
      wakeRequest(wake, await deps.box.open(wake.secretCiphertext), deps.apiURL, {
        id: claimed.id,
        attempt: claimed.attempt,
      }),
    send: deps.send,
    async finish(claimed, outcome) {
      const hint = await finishWake(db, claimed, outcome);
      if (hint) await deps.publish({ result: null, hints: [hint] });
      const delay = outcome === "retry" ? wakeRetryDelayMs(claimed.attempt) : null;
      if (delay !== null) loop.wake(timers.now() + delay);
    },
    reportFailure: (message) => console.warn(message),
  });
  const loop = createWorkerLoop(worker, () => (backlog ? timers.now() : undefined), {
    backstopMs: wakeBackstopMs,
    timers,
  });
  return { start: loop.start, trigger: () => loop.wake(), idle: loop.idle };
}
