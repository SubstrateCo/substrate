import { hostFixture } from "../../../testing/agent-work/host";
import { freshDatabase } from "../../../testing/database/database";
import { createRoutine } from "./routines";
import { fireRoutines, nextRoutineFireAt } from "./scheduler";
import { choice, expect, host, test } from "@anomaly/tear/mbt";

const start = Date.parse("2026-03-07T09:00:00Z");
const minute = 60_000;

async function open() {
  const f = await freshDatabase();
  const x = await hostFixture(f);
  for (const name of ["Digest", "Check-in"]) {
    await x.run((tx) =>
      createRoutine(
        tx,
        x.owner,
        x.agent.agentId,
        {
          name,
          prompt: name,
          cron: "* * * * *",
          timezone: "UTC",
          enabled: true,
          destination: null,
        },
        "owner",
        new Date(start),
      ),
    );
  }
  return { db: f.db, items: x.items, time: start };
}

type Tick = { minutes: number };

type Snapshot = { items: string[]; next: number | undefined };
const scheduler = host<Awaited<ReturnType<typeof open>>, Tick, number, Snapshot>({
  open,
  async act(app, { minutes }) {
    app.time += minutes * minute;
    const now = new Date(app.time);
    const next = await nextRoutineFireAt(app.db, now);
    const results = await Promise.all([
      fireRoutines(app.db, now, next ?? undefined),
      fireRoutines(app.db, now, next ?? undefined),
    ]);
    return results[0].result + results[1].result;
  },
  async observe(app) {
    const items = (await app.items()).map(({ body, sourceRef }) =>
      sourceRef.source === "routine" ? `${body}:${sourceRef.scheduledAt}` : "unexpected",
    );
    const next = await nextRoutineFireAt(app.db, new Date(app.time));
    return { items: items.sort(), next: next?.getTime() };
  },
});

export default test<Tick, number[], { scheduler: typeof scheduler }>({
  id: "competing-routine-schedulers",
  hosts: { scheduler },
  maxSteps: 5,
  state: () => [],
  choices: () => [0, 1, 15].map((minutes) => choice({ minutes })),
  act(w, tick) {
    w.hosts.scheduler.send(tick);
  },
  reply({ state }, { action }, fired) {
    expect(fired, "single-winner-per-occurrence").toEqual(action.minutes ? 2 : 0);
    if (action.minutes) state.push((state.at(-1) ?? start) + action.minutes * minute);
  },
  check({ state, snapshots }) {
    const items = state.flatMap((time) =>
      ["Digest", "Check-in"].map((name) => `${name}:${new Date(time).toISOString()}`),
    );
    expect(snapshots.scheduler, "latest-missed-occurrence-only").toEqual({
      items: items.sort(),
      next: (state.at(-1) ?? start) + minute,
    });
  },
});
