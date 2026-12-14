import { realtimeAudience, realtimeDetail, realtimeDomain } from "@substrate/contracts/realtime";

import { environment } from "../../../environment";
import { BackgroundWorkError } from "../../../shared/background-work-error";
import { createRedisSubscription } from "../../../shared/redis-subscription";
import type { Change } from "../hub";
import { Effect, Queue } from "effect";
import { z } from "zod";

const changes = z.array(
  z.object({
    id: z.uuid(),
    audience: realtimeAudience,
    domain: realtimeDomain,
    ...realtimeDetail,
  }),
);

export function createRealtimeSubscription({
  receive,
  setAvailable,
  url = environment.valkeyURL,
  topic = environment.realtimeChannel,
}: {
  receive: (changes: Change[]) => Promise<void>;
  setAvailable: (available: boolean) => void;
  url?: string;
  topic?: string;
}) {
  return createRedisSubscription(url, "Realtime", setAvailable, ({ client, fail, ready, down }) =>
    Effect.gen(function* () {
      const queue = yield* Queue.unbounded<Change[]>();
      yield* Effect.tryPromise({
        try: () =>
          client.subscribe(topic, (message) => {
            try {
              Queue.offerUnsafe(queue, changes.parse(JSON.parse(message)));
            } catch (cause) {
              fail(cause);
            }
          }),
        catch: (cause) => new BackgroundWorkError({ cause }),
      });
      ready();
      for (;;) {
        const batch = yield* Effect.raceFirst(Queue.take(queue), down);
        yield* Effect.tryPromise({
          try: () => receive(batch),
          catch: (cause) => new BackgroundWorkError({ cause }),
        });
      }
    }),
  );
}
