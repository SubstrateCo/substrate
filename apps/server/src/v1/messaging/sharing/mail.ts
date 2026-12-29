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
  return yield* startSharingMailLoop(
    createSharingMailWorker({
      claim: () =>
        Effect.tryPromise({
          try: async () => publish(await claimSharingMail(db)),
          catch: (cause) => new SharingMailPersistenceError({ cause }),
        }),
      send: (invitation) =>
        mail.sharingInvitation(invitation.email, {
          id: invitation.id,
          organizationName: invitation.organizationName,
        }),
      finish: (invitation, sent) =>
        Effect.tryPromise({
          try: async () => {
            return publish(await finishSharingMail(db, invitation.id, invitation.attempt, sent));
          },
          catch: (cause) => new SharingMailPersistenceError({ cause }),
        }),
      reportFailure: (message) => console.warn(message),
    }),
  );
});
