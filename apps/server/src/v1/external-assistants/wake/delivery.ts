import {
  claimWakes,
  finishWake,
  loadWake,
  wakeRetryDelayMs,
} from "@substrate/database/external-assistants";
import type { Database } from "@substrate/database/trusted";

import type { CommittedPublisher } from "../../../shared/committed";
import type { SecretBox } from "../../../shared/secret-box";
import { wakeRequest } from "./request";
import type { SendWake } from "./sender";
import { createWakeWorker } from "./worker";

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
}) {
  const { db } = deps;
  return createWakeWorker({
    claim: () => claimWakes(db),
    load: (claimed) => loadWake(db, claimed),
    build: async (claimed, wake) =>
      wakeRequest(wake, await deps.box.open(wake.secretCiphertext), deps.apiURL, {
        id: claimed.id,
        attempt: claimed.attempt,
      }),
    send: deps.send,
    retryDelayMs: wakeRetryDelayMs,
    async finish(claimed, outcome) {
      const hint = await finishWake(db, claimed, outcome);
      if (hint) await deps.publish({ result: null, hints: [hint] });
    },
    reportFailure: (message) => console.warn(message),
  });
}
