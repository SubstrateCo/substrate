import { organizationId, runtimeFixture } from "./test-support.ts";
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";

type Action = { op: "sync" | "stop" | "complete" | "shutdown" };
type Fixture = Awaited<ReturnType<typeof runtimeFixture>>;
type App = { fixture: Fixture; turnId: string; retired: boolean };
type Snapshot = {
  retired: boolean;
  live: number;
  native: number;
  finishes: number;
  terminalEvents: number;
};

const runtime = host<App, Action, null, Snapshot>({
  async open() {
    const fixture = await runtimeFixture();
    await fixture.runtime.start();
    const { turnId } = await fixture.message();
    return { fixture, turnId, retired: false };
  },
  async act(app, action) {
    const { fixture: f, turnId } = app;
    switch (action.op) {
      case "sync":
        await f.runtime.sync();
        break;
      case "stop":
        if (f.runtime.liveTurnIds().includes(turnId) && !app.retired) {
          f.control.stop(turnId);
          await f.runtime.sync();
        }
        break;
      case "complete":
        if (f.runtime.liveTurnIds().includes(turnId))
          await f.emit(turnId, { type: "turn.completed", result: { status: "interrupted" } });
        break;
      case "shutdown":
        await f.runtime.shutdown();
        app.retired = true;
        break;
    }
    await f.settle();
    return null;
  },
  async observe({ fixture: f, turnId, retired }) {
    const events = await f.store.events.list(organizationId, turnId);
    return {
      retired,
      live: f.runtime.liveTurnIds().length,
      native: f.nativeSessions().length,
      finishes: f.hostCalls("finish").filter((call) => call.turnId === turnId).length,
      terminalEvents: events.filter((event) => event.kind === "turn_finished").length,
    };
  },
  close: ({ fixture }) => fixture.close(),
});

export default test<Action, undefined, { runtime: typeof runtime }>({
  id: "agent-host-control",
  maxSteps: 10,
  concurrency: 2,
  hosts: { runtime },
  choices(): Choice<Action>[] {
    return [
      choice<Action>({ op: "sync" }),
      choice<Action>({ op: "stop" }),
      choice<Action>({ op: "complete" }),
      choice<Action>({ op: "shutdown" }),
    ];
  },
  act(w, action) {
    w.hosts.runtime.send(action);
  },
  check(w) {
    const s = w.snapshots.runtime;
    assert(s.finishes <= 1, "finish-once");
    assert(s.terminalEvents <= 1, "terminal-event-once");
    if (s.retired) {
      assert(s.live === 0, "shutdown-no-live-turns");
      assert(s.native === 0, "shutdown-no-native-sessions");
      assert(s.terminalEvents === 1, "shutdown-records-terminal-event");
    }
  },
});
