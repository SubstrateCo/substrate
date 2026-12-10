import type { DatabaseExecutor } from "../../../core/executor";
import { queueAgentPushes } from "./agent-pushes";
import {
  claimPushes,
  finishPush,
  forgetPushSubscription,
  loadPushDelivery,
  pushRetryDelayMs,
  type ClaimedPush,
} from "./push";
import { DateTime, Effect, Schema } from "effect";

export class PushPersistenceError extends Schema.TaggedError<
  PushPersistenceError,
  { readonly brand: unique symbol }
>()("PushPersistenceError", {
  operation: Schema.Literals(["claim", "load", "forget", "finish", "queueAgentWork"]),
  cause: Schema.Defect(),
}) {}

export function createPushDeliveryRepository(db: DatabaseExecutor, webURL: string) {
  const execute = <T>(operation: PushPersistenceError["operation"], work: () => Promise<T>) =>
    Effect.tryPromise({
      try: work,
      catch: (cause) => {
        if (cause instanceof TypeError || cause instanceof ReferenceError) throw cause;
        return new PushPersistenceError({ operation, cause });
      },
    });
  return {
    // PostgreSQL writes cannot be aborted here. Observe settlement before reporting interruption.
    claim: () => execute("claim", () => claimPushes(db)).pipe(Effect.uninterruptible),
    load: (claimed: ClaimedPush) => execute("load", () => loadPushDelivery(db, claimed, webURL)),
    forget: (endpoint: string) =>
      execute("forget", () => forgetPushSubscription(db, endpoint)).pipe(Effect.uninterruptible),
    finish: (claimed: ClaimedPush, retry: boolean) =>
      Effect.gen(function* () {
        const now = yield* DateTime.nowAsDate;
        yield* execute("finish", () => finishPush(db, claimed, retry, now));
        const delay = retry ? pushRetryDelayMs(claimed.attempt) : null;
        return delay === null ? undefined : now.getTime() + delay;
      }).pipe(Effect.uninterruptible),
    queueAgentWork: (userIds: string[]) =>
      execute("queueAgentWork", () => queueAgentPushes(db, userIds)).pipe(Effect.uninterruptible),
  };
}
