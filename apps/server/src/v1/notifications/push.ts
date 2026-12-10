import { createPushDeliveryRepository, type Database } from "@substrate/database/trusted";

import { createPushSender } from "./push-client";
import { startPushLoop } from "./push-loop";
import { createPushWorker } from "./push-worker";
import { Effect, Scope } from "effect";

export interface PushConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export const createPush = Effect.fn("createPush")(function* (deps: {
  db: Database;
  config: PushConfig;
  webURL: string;
}) {
  const repository = createPushDeliveryRepository(deps.db, deps.webURL);
  const scope = yield* Effect.scope;
  // Register queueing first, so shutdown closes delivery before draining queued database work.
  const queueScope = yield* Scope.fork(scope);
  const loop = yield* startPushLoop(
    createPushWorker({
      ...repository,
      send: createPushSender(deps.config),
      reportFailure: (message) => console.warn(message),
    }),
  );
  const trigger = Effect.suspend(() =>
    scope.state._tag === "Closed" ? Effect.void : loop.trigger,
  );

  return {
    trigger,
    idle: loop.idle,
    /** Queue owners' new agent items without delaying the committed mutation. */
    queueAgentWork: (userIds: string[]) =>
      Effect.suspend(() => {
        if (scope.state._tag === "Closed" || !userIds.length) return Effect.void;
        return repository.queueAgentWork(userIds).pipe(
          Effect.flatMap((queued) => (queued ? trigger : Effect.void)),
          Effect.catchTag("PushPersistenceError", () =>
            Effect.logWarning("Agent Web Push alerts could not be queued."),
          ),
          Effect.catchDefect(() =>
            Effect.logError("Agent Web Push queueing stopped on an unexpected defect."),
          ),
          Effect.forkIn(queueScope),
          Effect.asVoid,
        );
      }),
  };
});
