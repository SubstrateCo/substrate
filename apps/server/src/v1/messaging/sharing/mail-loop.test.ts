import { startSharingMailLoop } from "./mail-loop";
import { expect, test } from "bun:test";
import { Effect, Logger } from "effect";
import { TestClock } from "effect/testing";

test("successful mail batches forward backlog and retry deadlines", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      let runs = 0;
      const loop = yield* startSharingMailLoop(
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

test("unexpected defects are reported without mail secrets and recover at the backstop", async () => {
  const logs: unknown[] = [];
  const logger = Logger.make(({ message, cause, logLevel }) => {
    logs.push({ message, cause, logLevel });
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      let runs = 0;
      const loop = yield* startSharingMailLoop(
        Effect.suspend(() => {
          runs++;
          return runs === 1
            ? Effect.die(new Error("SMTP password=secret"))
            : Effect.succeed({ backlog: false });
        }),
      );
      yield* loop.idle;
      expect(logs).toHaveLength(1);
      expect(logs[0]).toMatchObject({ logLevel: "Error" });
      expect(JSON.stringify(logs)).not.toContain("secret");
      yield* TestClock.adjust(299_999);
      expect(runs).toBe(1);
      yield* TestClock.adjust(1);
      yield* loop.idle;
      expect(runs).toBe(2);
    }).pipe(Effect.scoped, Effect.provide([TestClock.layer(), Logger.layer([logger])])),
  );
});
