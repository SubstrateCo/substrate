import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { recordQueries } from "../../../../../packages/database/src/testing/queries";
import { fakeTimers } from "../../shared/test-support";
import { createPush } from "./push";
import { expect, test } from "bun:test";

setupDatabase();

test("idle push delivery reads at start and every 5 minutes, not every 30 s", async () => {
  const clock = fakeTimers(0, () => push.idle());
  const reads: number[] = [];
  const { db } = recordQueries(() => reads.push(clock.timers.now()));
  const push = createPush({
    db,
    config: { publicKey: "public", privateKey: "private", subject: "mailto:ops@example.com" },
    webURL: "https://app.example.com",
    timers: clock.timers,
  });
  const stop = push.start();
  await clock.advance(10 * 60_000);
  // Each run clears stale pushes, then claims due ones: once for notifications, once for agent items.
  expect(reads).toEqual([0, 300_000, 600_000].flatMap((at) => [at, at, at, at]));
  await stop();
});
