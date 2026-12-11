import { mailRetryDelayMs } from "@substrate/database/messaging";

import type { MailDeliveryError } from "../../../mail/errors";
import type { SharingMailPersistenceError } from "./mail-errors";
import { Clock, Effect, Result } from "effect";

interface Invitation {
  id: string;
  email: string;
  attempt: number;
  name: string | null;
  organizationName: string;
  connection?: boolean;
}

interface Dependencies {
  claim(): Effect.Effect<Invitation | null, SharingMailPersistenceError>;
  send(invitation: Invitation): Effect.Effect<void, MailDeliveryError>;
  finish(invitation: Invitation, sent: boolean): Effect.Effect<void, SharingMailPersistenceError>;
  reportFailure(message: string): void;
}

/** The most invitations one run attempts. */
export const sharingMailBatch = 30;

export interface SharingMailRunResult {
  retryAt?: number;
  backlog: boolean;
}

export const createSharingMailWorker = (
  dependencies: Dependencies,
): Effect.Effect<SharingMailRunResult> =>
  Effect.gen(function* () {
    let retryAt: number | undefined;
    const flush = Effect.gen(function* () {
      for (let i = 0; i < sharingMailBatch; i++) {
        const invitation = yield* dependencies.claim();
        if (!invitation) return { retryAt, backlog: false };
        const result = yield* Effect.result(dependencies.send(invitation));
        const sent = Result.isSuccess(result);
        if (!sent)
          yield* Effect.sync(() =>
            dependencies.reportFailure("Sharing invitation delivery failed; it will be retried."),
          );
        // Settle the attempt even if SMTP failed. Only the stored claim permits another send.
        yield* dependencies.finish(invitation, sent);
        if (!sent) {
          const now = yield* Clock.currentTimeMillis;
          retryAt = Math.min(retryAt ?? Infinity, now + mailRetryDelayMs(invitation.attempt));
        }
      }
      return { retryAt, backlog: true };
    });
    return yield* flush.pipe(
      Effect.catchTag("SharingMailPersistenceError", () =>
        Effect.sync(() => {
          dependencies.reportFailure(
            "Sharing invitation delivery is unavailable; pending mail will be retried.",
          );
          return { retryAt, backlog: false };
        }),
      ),
    );
  });
