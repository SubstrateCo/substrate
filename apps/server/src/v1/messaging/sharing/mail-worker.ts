import type { MailDeliveryError } from "../../../mail/errors";
import type { BatchRunResult } from "../../../shared/batch-run";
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
  finish(
    invitation: Invitation,
    sent: boolean,
  ): Effect.Effect<number | null, SharingMailPersistenceError>;
  reportFailure(message: string): void;
}

export const sharingMailBatch = 30;

export const createSharingMailWorker = (
  dependencies: Dependencies,
): Effect.Effect<BatchRunResult> =>
  Effect.gen(function* () {
    let retryAt: number | undefined;
    const flush = Effect.gen(function* () {
      for (let i = 0; i < sharingMailBatch; i++) {
        const invitation = yield* dependencies.claim();
        if (!invitation) return { retryAt, backlog: false };
        // Bound the wait inside the five-minute lease. The SMTP pool still drains
        // admitted sends, so a timeout cannot prove that the provider rejected it.
        const result = yield* dependencies
          .send(invitation)
          .pipe(Effect.interruptible, Effect.timeout("4 minutes"), Effect.result);
        const sent = Result.isSuccess(result);
        const delay = yield* dependencies.finish(invitation, sent);
        if (!sent)
          yield* Effect.sync(() =>
            dependencies.reportFailure("Sharing invitation delivery failed."),
          );
        if (delay !== null) {
          const now = yield* Clock.currentTimeMillis;
          retryAt = Math.min(retryAt ?? Infinity, now + delay);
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
