import { claimThreadReply, type Database } from "@substrate/database/trusted";

import { BackgroundWorkError } from "../../shared/background-work-error";
import type { CommittedPublisher } from "../../shared/committed";
import { createWakeLoop } from "../../shared/wake-loop";
import { decideAddressee } from "./decision-gateway";
import type { LanguageModel } from "ai";
import { Clock, Effect } from "effect";

interface Dependencies {
  db: Database;
  model: LanguageModel | null | undefined;
  publish: CommittedPublisher;
}

const persist = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (cause) => new BackgroundWorkError({ cause }) });

export const resolveThreadReply = Effect.fn("resolveThreadReply")(function* ({
  db,
  model,
  publish,
}: Dependencies) {
  const now = yield* Clock.currentTimeMillis;
  const claim = yield* persist(() => claimThreadReply(db, new Date(now)));
  if (!claim) return;
  // Only inference is interruptible. Finish the lease even if the provider stalls.
  const target =
    model && claim.packet
      ? yield* Effect.interruptible(decideAddressee(model, claim.packet))
      : null;
  const finished = yield* Clock.currentTimeMillis;
  const committed = yield* persist(() => claim.complete(target, new Date(finished)));
  yield* persist(() => publish(committed));
  return 0;
});

export const createThreadDecisions = (deps: Dependencies) =>
  createWakeLoop(resolveThreadReply(deps), {
    backstopMs: 30_000,
    reportFailure: () =>
      console.error("Thread decision failed; pending leases will be checked again."),
  });
