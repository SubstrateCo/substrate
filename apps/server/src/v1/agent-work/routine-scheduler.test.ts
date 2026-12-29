import type { Committed } from "@substrate/database";

import { commit } from "../../../../../packages/database/src/core/effects";
import { createRoutine } from "../../../../../packages/database/src/features/agent-work/routines/routines";
import { hostFixture } from "../../../../../packages/database/src/testing/agent-work/host";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { recordQueries, selectsFrom } from "../../../../../packages/database/src/testing/queries";
import { effectClock } from "../../shared/test-support";
import { createRoutineScheduler } from "./routine-scheduler";
import { expect, test } from "bun:test";
import { Effect } from "effect";

const f = setupDatabase();
const minute = 60_000;

test("the scheduler reads every 5 minutes while idle, wakes on a routine write and fires at the due time", async () => {
  const x = await hostFixture(f);
  const start = Date.parse("2026-03-07T12:00:00Z");
  let idle = Effect.void;
  await using clock = await effectClock(start, () => idle);
  const reads: number[] = [];
  const { db, queries } = recordQueries(() => reads.push(clock.now() - start));
  const scheduler = await clock.run(
    createRoutineScheduler({
      db,
      publish: async <T>(committed: Committed<T>) => committed.result,
    }),
  );
  idle = scheduler.idle;
  await clock.advance(10 * minute);
  // Without routines: one read at start and one per backstop, not one every 30 s.
  expect(reads).toEqual([0, 5 * minute, 10 * minute]);

  const created = await commit(f.db, (tx) =>
    createRoutine(
      tx,
      x.owner,
      x.agent.agentId,
      {
        name: "Check-in",
        prompt: "Check in.",
        cron: "15 12 * * *",
        timezone: "UTC",
        enabled: true,
        destination: null,
      },
      "owner",
      new Date(clock.now()),
    ),
  );
  // The write tells the publisher to wake the scheduler, which reads the new earliest time.
  expect(created.routines).toBe(true);
  reads.length = 0;
  clock.runSync(scheduler.wake());
  await clock.settle();
  expect(reads).toEqual([10 * minute]);
  await clock.advance(5 * minute - 1);
  expect(reads).toEqual([10 * minute]);
  expect(await x.items()).toEqual([]);
  queries.length = 0;
  await clock.advance(1);
  expect(reads[1]).toBe(15 * minute);
  expect(await x.items()).toHaveLength(1);
  // Earliest time, claim, then the next wake time.
  const scheduleReads = queries.filter((query) => selectsFrom(query, "agent_routines"));
  expect(scheduleReads.length).toBeLessThanOrEqual(3);
});
