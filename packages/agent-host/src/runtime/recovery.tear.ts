import { runtimeFixture } from "./test-support.ts";
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";

type Action = { op: "hint" | "restore" | "advance"; ms: number };
type App = {
  f: Awaited<ReturnType<typeof runtimeFixture>>;
  offline: boolean;
  attempts: number;
  expected: number;
  remaining: number;
  recovered: boolean;
};

const runtime = host<App, Action, null, { bounded: boolean; resumed: boolean }>({
  async open() {
    const f = await runtimeFixture();
    await f.runtime.start();
    await f.message();
    const app = { f, offline: true, attempts: 0, expected: 1, remaining: 5000, recovered: false };
    const recover = f.control.api.recover.bind(f.control.api);
    f.control.api.recover = async (...args) => {
      // Bound the fixture even if a regression causes a tight loop.
      if (++app.attempts <= 12 && app.offline) throw new TypeError("offline");
      return recover(...args);
    };
    await f.restart();
    return app;
  },
  async act(app, action) {
    if (action.op === "restore") app.offline = false;
    if (action.op === "advance") {
      app.remaining -= action.ms;
      if (!app.recovered && app.remaining <= 0) {
        app.expected++;
        app.recovered = !app.offline;
        app.remaining = 5000 * 2 ** (app.expected - 1);
      }
      await app.f.advance(action.ms);
    } else await app.f.runtime.sync();
    await app.f.settle();
    return null;
  },
  observe(app) {
    const turns = app.f.turns();
    return {
      bounded: app.attempts === app.expected,
      resumed: app.recovered
        ? turns.length === 2 &&
          turns[1]!.context.turnId === turns[0]!.context.turnId &&
          turns[1]!.context.attempt === 2
        : turns.length === 1,
    };
  },
  close: ({ f }) => f.close(),
});

export default test<Action, undefined, { runtime: typeof runtime }>({
  id: "agent-host-recovery",
  maxSteps: 7,
  hosts: { runtime },
  choices(): Choice<Action>[] {
    return [
      choice<Action>({ op: "hint", ms: 0 }),
      choice<Action>({ op: "restore", ms: 0 }),
      ...[4999, 1, 5000, 10000].map((ms) => choice<Action>({ op: "advance", ms })),
    ];
  },
  act(w, action) {
    w.hosts.runtime.send(action);
  },
  check(w) {
    assert(w.snapshots.runtime.bounded, "one-recovery-per-deadline");
    assert(w.snapshots.runtime.resumed, "resume-after-recovery");
  },
});
