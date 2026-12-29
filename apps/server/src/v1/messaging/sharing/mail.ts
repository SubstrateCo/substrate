import type { Committed } from "@substrate/database";
import { claimSharingMail, finishSharingMail } from "@substrate/database/messaging";
import type { Database } from "@substrate/database/trusted";

import type { MailService } from "../../../mail/service";
import type { CommittedPublisher } from "../../../shared/committed";
import { SharingMailPersistenceError } from "./mail-errors";
import { startSharingMailLoop } from "./mail-loop";
import { createSharingMailWorker } from "./mail-worker";
import { Effect } from "effect";

export const createSharingMail = Effect.fn("createSharingMail")(function* (deps: {
  db: Database;
  mail: MailService;
  publish: CommittedPublisher;
}) {
  const { db, mail, publish } = deps;
  const persist = <T>(work: () => Promise<Committed<T>>) =>
    Effect.tryPromise({
      try: async () => publish(await work()),
      catch: (cause) => new SharingMailPersistenceError({ cause }),
    });
  return yield* startSharingMailLoop(
    createSharingMailWorker({
      claim: () => persist(() => claimSharingMail(db)),
      send: (invitation) =>
        mail.sharingInvitation(invitation.email, {
          id: invitation.id,
          organizationName: invitation.organizationName,
        }),
      finish: (invitation, sent) =>
        persist(() => finishSharingMail(db, invitation.id, invitation.attempt, sent)),
      reportFailure: (message) => console.warn(message),
    }),
  );
});
