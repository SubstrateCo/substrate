import { organizationId, runtimeFixture } from "./test-support.ts";
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";

type Action = { op: "sync" | "settings" };
type App = { f: Awaited<ReturnType<typeof runtimeFixture>>; sessionId: string };

const desktop = host({
  async open() {
    const f = await runtimeFixture();
    await f.runtime.start();
    const { sessionId } = await f.message();
    f.apps.enabledApps = ["messages", "agents", "tasks"];
    f.control.outage.host = true;
    return { f, sessionId };
  },
  async act({ f }: App, action: Action) {
    if (action.op === "settings") f.runtime.agentsChanged();
    else {
      f.control.outage.host = false;
      await f.runtime.sync();
    }
    await f.settle();
    return null;
  },
  async observe({ f, sessionId }: App) {
    const session = await f.store.nativeSessions.get(organizationId, sessionId);
    return {
      online: !f.control.outage.host,
      pending: !!session?.rotation,
      submissions: f.hostCalls("submitEpoch").length,
    };
  },
  close: ({ f }: App) => f.close(),
});

export default test<Action, undefined, { desktop: typeof desktop }>({
  id: "agent-epoch-refresh",
  maxSteps: 10,
  concurrency: 2,
  hosts: { desktop },
  choices(): Choice<Action>[] {
    return [choice<Action>({ op: "sync" }), choice<Action>({ op: "settings" })];
  },
  act(w, action) {
    w.hosts.desktop.send(action);
  },
  check(w) {
    const { online, pending, submissions } = w.snapshots.desktop;
    assert(submissions <= 1, "one-handoff-per-epoch");
    if (online && pending) assert(submissions === 1, "pending-rotation-reaches-server");
  },
});
