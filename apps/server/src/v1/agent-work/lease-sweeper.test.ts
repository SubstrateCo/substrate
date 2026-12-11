import type { RealtimeHint } from "@substrate/contracts/realtime";
import type { Committed } from "@substrate/database";
import { desktopDevices } from "@substrate/database/schema";

import { hostFixture } from "../../../../../packages/database/src/testing/agent-work/host";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { recordQueries } from "../../../../../packages/database/src/testing/queries";
import { effectClock } from "../../shared/test-support";
import { createLeaseSweeper } from "./lease-sweeper";
import { expect, test } from "bun:test";
import { Effect } from "effect";

const f = setupDatabase();
const minute = 60_000;

async function setup() {
  const start = Date.now();
  let idle = Effect.void;
  const clock = await effectClock(start, () => idle);
  const reads: number[] = [];
  const { db } = recordQueries((query) => {
    if (query.startsWith("SELECT LEAST")) reads.push(clock.now() - start);
  });
  const hints: RealtimeHint[] = [];
  const sweeper = await clock.run(
    createLeaseSweeper({
      db,
      publish: async <T>(committed: Committed<T>) => {
        hints.push(...committed.hints);
        return committed.result;
      },
    }),
  );
  idle = sweeper.idle;
  return { clock, reads, hints, sweeper, start, [Symbol.asyncDispose]: clock.stop };
}

test("an idle lease sweeper reads once at start and every 5 minutes, not every minute", async () => {
  await using s = await setup();
  const stop = s.clock.stop;
  await s.clock.advance(10 * minute);
  expect(s.reads).toEqual([0, 5 * minute, 10 * minute]);
  await stop();
});

test("agent activity wakes the sweeper, which hints the owner when the desktop's window ends", async () => {
  await using s = await setup();
  const stop = s.clock.stop;
  await s.clock.settle();
  await hostFixture(f);
  await f.db.update(desktopDevices).set({ lastSeenAt: new Date(s.start) });
  s.clock.runSync(s.sweeper.changed([{ domain: "messaging" }]));
  s.clock.runSync(s.sweeper.changed([{ domain: "agent-work" }]));
  await s.clock.advance(minute);
  expect(s.reads).toEqual([0, minute]);
  expect(s.hints).toEqual([]);
  // The desktop was last seen at the start: it leaves its 90-second window then.
  await s.clock.advance(30_000);
  expect(s.reads.slice(0, 3)).toEqual([0, minute, 90_000]);
  expect(s.hints).toContainEqual({
    audience: ["user", "alice"],
    domain: "agent-work",
    scope: "devices",
  });
  await stop();
});
