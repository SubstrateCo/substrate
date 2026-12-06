import {
  claimSharingMail,
  finishSharingMail,
  mailRetryDelayMs,
} from "@substrate/database/messaging";
import type { Database } from "@substrate/database/trusted";

import type { MailService } from "../../../mail/service";
import type { CommittedPublisher } from "../../../shared/committed";
import { createWorkerLoop, systemTimers, type Timers } from "../../../shared/wake-loop";
import { SharingMailWorker, sharingMailBatch } from "./mail-worker";

/** Finds invitations whose wake a crash lost, and attempts a crash left claimed. */
const sharingMailBackstopMs = 5 * 60_000;

export function createSharingMail(deps: {
  db: Database;
  mail: MailService;
  publish: CommittedPublisher;
  timers?: Timers;
}) {
  const { db, mail, publish: publishCommitted, timers = systemTimers } = deps;
  // Invitations attempted in the current run: a full batch means more may wait.
  let attempted = 0;
  const worker = new SharingMailWorker({
    claim: async () => publishCommitted(await claimSharingMail(db)),
    send: (invitation) =>
      mail.sharingInvitation(invitation.email, {
        id: invitation.id,
        organizationName: invitation.organizationName,
      }),
    finish: async (invitation, sent) => {
      attempted++;
      await publishCommitted(await finishSharingMail(db, invitation.id, invitation.attempt, sent));
      // A failed attempt is retried when its backoff ends.
      if (!sent) loop.wake(timers.now() + mailRetryDelayMs(invitation.attempt));
    },
    reportFailure: (message) => console.warn(message),
  });
  // A new invitation wakes the worker as its write commits; failed attempts wake it at their retry.
  const loop = createWorkerLoop(
    worker,
    () => {
      const full = attempted >= sharingMailBatch;
      attempted = 0;
      return full ? timers.now() : undefined;
    },
    { backstopMs: sharingMailBackstopMs, timers },
  );
  return { start: loop.start, trigger: () => loop.wake(), idle: loop.idle };
}
