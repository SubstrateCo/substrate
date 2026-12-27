import { deferred, runtimeFixture } from "./test-support.ts";
import { assert, choice, host, test } from "@anomaly/tear/mbt";

type Action = "release" | "sync" | "resume";
type App = {
  f: Awaited<ReturnType<typeof runtimeFixture>>;
  turnId: string;
  resume: () => void;
  opened: boolean;
  released: boolean;
  expected: number;
};

const runtime = host<App, Action, null, { actual: number; expected: number }>({
  async open() {
    const f = await runtimeFixture();
    await f.runtime.start();
    const gate = deferred<void>();
    f.hooks.command = (command, next) =>
      command.type === "open" ? gate.promise.then(next) : undefined;
    const { turnId } = await f.message();
    return { f, turnId, resume: () => gate.resolve(), opened: false, released: false, expected: 0 };
  },
  async act(app, action) {
    if (action === "release" && !app.released) {
      app.released = true;
      app.f.control.release(app.turnId);
      await app.f.hint();
    }
    if (action === "sync") await app.f.runtime.sync();
    if (action === "resume" && !app.opened) {
      app.opened = true;
      if (!app.released) app.expected = 1;
      app.resume();
    }
    await app.f.settle();
    return null;
  },
  observe: ({ f, expected }) => ({ actual: f.turns().length, expected }),
  async close(app) {
    app.resume();
    await app.f.close();
  },
});

export default test<Action, undefined, { runtime: typeof runtime }>({
  id: "agent-host-open",
  maxSteps: 5,
  hosts: { runtime },
  choices: () => [choice<Action>("release"), choice<Action>("sync"), choice<Action>("resume")],
  act(w, action) {
    w.hosts.runtime.send(action);
  },
  check(w) {
    const { actual, expected } = w.snapshots.runtime;
    assert(actual === expected, "only-open-with-current-lease-submits-once");
  },
});
