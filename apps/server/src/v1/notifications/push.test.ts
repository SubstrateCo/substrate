import type { Database } from "@substrate/database/trusted";

import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { recordQueries } from "../../../../../packages/database/src/testing/queries";
import { createPush } from "./push";
import { expect, test } from "bun:test";
import { Clock, Effect, Exit, Scope } from "effect";
import { TestClock } from "effect/testing";

setupDatabase();

test("idle push delivery reads at start and every 5 minutes, not every 30 s", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const clock = yield* Clock.Clock;
      const reads: number[] = [];
      const { db } = recordQueries(() => reads.push(clock.currentTimeMillisUnsafe()));
      const push = yield* createPush({
        db,
        config: { publicKey: "public", privateKey: "private", subject: "mailto:ops@example.com" },
        webURL: "https://app.example.com",
      });
      yield* push.idle;
      for (let i = 0; i < 2; i++) {
        yield* TestClock.adjust(5 * 60_000);
        yield* push.idle;
      }
      // Each run clears stale pushes, then claims due ones, for notifications and agent items.
      expect(reads).toEqual([0, 300_000, 600_000].flatMap((at) => [at, at, at, at]));
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("a closed scope admits no more delivery or agent queue work", async () => {
  const reads: string[] = [];
  const { db } = recordQueries((query) => reads.push(query));
  const scope = Effect.runSync(Scope.make());
  const push = Effect.runSync(
    createPush({
      db,
      config: { publicKey: "public", privateKey: "private", subject: "mailto:ops@example.com" },
      webURL: "https://app.example.com",
    }).pipe(Effect.provideService(Scope.Scope, scope)),
  );
  try {
    await Effect.runPromise(push.idle);
  } finally {
    await Effect.runPromise(Scope.close(scope, Exit.void));
  }
  const before = reads.length;
  Effect.runSync(push.trigger);
  Effect.runSync(push.queueAgentWork(["bob"]));
  await Effect.runPromise(push.idle);
  expect(reads).toHaveLength(before);
});

test("agent queue work is nonblocking, tracked by the scope and not admitted during shutdown", async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let queued = 0;
  const recorded = recordQueries();
  const db = new Proxy(recorded.db, {
    get(target, property: keyof Database) {
      if (property !== "selectDistinct") return target[property];
      return () => ({
        from: () => ({
          innerJoin: () => ({
            where: async () => {
              queued++;
              entered.resolve();
              await release.promise;
              return [];
            },
          }),
        }),
      });
    },
  });
  const scope = Effect.runSync(Scope.make());
  const push = Effect.runSync(
    createPush({
      db,
      config: { publicKey: "public", privateKey: "private", subject: "mailto:ops@example.com" },
      webURL: "https://app.example.com",
    }).pipe(Effect.provideService(Scope.Scope, scope)),
  );
  let closed = false;
  let closing: Promise<void> | undefined;
  try {
    await Effect.runPromise(push.idle);
    Effect.runSync(push.queueAgentWork(["bob"]));
    await entered.promise;
    closing = Effect.runPromise(Scope.close(scope, Exit.void)).then(() => {
      closed = true;
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(closed).toBe(false);
    Effect.runSync(push.queueAgentWork(["alice"]));
    Effect.runSync(push.trigger);
    expect(queued).toBe(1);
  } finally {
    release.resolve();
    await (closing ?? Effect.runPromise(Scope.close(scope, Exit.void)));
  }
  expect(closed).toBe(true);
});
