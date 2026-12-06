import type { RealtimeHint } from "@substrate/contracts/realtime";
import type { Committed } from "@substrate/database";
import { desktopDevices } from "@substrate/database/schema";

import { hostFixture } from "../../../../../packages/database/src/testing/agent-work/host";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { recordQueries } from "../../../../../packages/database/src/testing/queries";
import { fakeTimers } from "../../shared/test-support";
import { createLeaseSweeper } from "./lease-sweeper";
import { expect, test } from "bun:test";

const f = setupDatabase();
const minute = 60_000;

function setup() {
  const start = Date.now();
  const clock = fakeTimers(start, () => sweeper.idle());
  const reads: number[] = [];
  const { db } = recordQueries((query) => {
    if (query.startsWith("SELECT LEAST")) reads.push(clock.timers.now() - start);
  });
  const hints: RealtimeHint[] = [];
  const sweeper = createLeaseSweeper({
    db,
    publish: async <T>(committed: Committed<T>) => {
      hints.push(...committed.hints);
      return committed.result;
    },
    timers: clock.timers,
  });
  return { clock, reads, hints, sweeper, start };
}

test("an idle lease sweeper reads once at start and every 5 minutes, not every minute", async () => {
  const s = setup();
  const stop = s.sweeper.start();
  await s.clock.advance(10 * minute);
  expect(s.reads).toEqual([0, 5 * minute, 10 * minute]);
  await stop();
});

test("agent activity wakes the sweeper, which hints the owner when the desktop's window ends", async () => {
  const s = setup();
  const stop = s.sweeper.start();
  await s.clock.settle();
  await hostFixture(f);
  await f.db.update(desktopDevices).set({ lastSeenAt: new Date(s.start) });
  s.sweeper.changed([{ domain: "messaging" }]);
  s.sweeper.changed([{ domain: "agent-work" }]);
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
