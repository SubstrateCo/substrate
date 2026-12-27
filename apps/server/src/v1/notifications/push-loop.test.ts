import { PushPersistenceError } from "@substrate/database/trusted";

import { startPushLoop } from "./push-loop";
import { expect, test } from "bun:test";
import { Effect, Logger } from "effect";
import { TestClock } from "effect/testing";

test("successful push batches forward backlog and retry deadlines", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      let runs = 0;
      const loop = yield* startPushLoop(
        Effect.sync(() => ({ backlog: ++runs === 1, retryAt: runs === 1 ? 60_000 : undefined })),
      );
      yield* loop.idle;
      yield* TestClock.adjust(1_000);
      yield* loop.idle;
      expect(runs).toBe(2);
      yield* TestClock.adjust(59_000);
      yield* loop.idle;
      expect(runs).toBe(3);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test.each(["failure", "defect"] as const)(
  "%s logs no secrets and recovers at the backstop",
  async (kind) => {
    const logs: unknown[] = [];
    const logger = Logger.make(({ message, cause, logLevel }) => {
      logs.push({ message, cause, logLevel });
    });
    await Effect.runPromise(
      Effect.gen(function* () {
        let runs = 0;
        const loop = yield* startPushLoop(
          Effect.suspend(() => {
            runs++;
            if (runs > 1) return Effect.succeed({ backlog: false });
            const cause = new Error("token=secret");
            return kind === "defect"
              ? Effect.die(cause)
              : Effect.fail(new PushPersistenceError({ operation: "claim", cause }));
          }),
        );
        yield* loop.idle;
        expect(logs).toHaveLength(1);
        expect(logs[0]).toMatchObject({ logLevel: kind === "defect" ? "Error" : "Warn" });
        expect(JSON.stringify(logs)).not.toContain("secret");
        yield* TestClock.adjust(299_999);
        expect(runs).toBe(1);
        yield* TestClock.adjust(1);
        yield* loop.idle;
        expect(runs).toBe(2);
      }).pipe(Effect.scoped, Effect.provide([TestClock.layer(), Logger.layer([logger])])),
    );
  },
);
