import { agentId, organizationId, runtimeFixture } from "./test-support.ts";
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";

type Action = { op: "sync" | "settings" | "restart" | "message" | "finish" };
type Fixture = Awaited<ReturnType<typeof runtimeFixture>>;
type App = {
  f: Fixture;
  sent: Awaited<ReturnType<Fixture["message"]>>;
  changed: boolean;
  requested: boolean;
  finished: boolean;
};

const desktop = host({
  async open() {
    const f = await runtimeFixture();
    await f.runtime.start();
    const sent = await f.message();
    await f.completeWithReply(sent.turnId);
    f.apps.enabledApps = ["messages", "agents", "tasks"];
    f.control.outage.host = true;
    return { f, sent, changed: false, requested: false, finished: false };
  },
  async act(app: App, action: Action) {
    const { f, sent } = app;
    if (action.op === "settings") {
      app.changed = true;
      f.runtime.agentsChanged();
    } else if (action.op === "restart") {
      await f.restart();
    } else if (action.op === "message") {
      app.requested = true;
      await f.message({ dmReplyTo: sent });
    } else if (action.op === "finish") {
      const handoff = f.turns().at(-1)!;
      const saved = await f.runtime.handleLocalTool({
        tool: "save_handoff",
        organizationId,
        agentId,
        sessionId: sent.sessionId,
        turn: handoff.context,
        input: { objectives: "Keep the owner's format.", openWork: "", references: [] },
      });
      assert(saved.success, "handoff-saved");
      app.finished = true;
      await f.emit(handoff.turnId, { type: "turn.completed", result: { status: "completed" } });
      await f.hint();
    } else {
      f.control.outage.host = false;
      await f.runtime.sync();
    }
    await f.settle();
    return null;
  },
  async observe({ f, sent, changed, requested, finished }: App) {
    const session = await f.store.nativeSessions.get(organizationId, sent.sessionId);
    const turns = f.turns();
    return {
      changed,
      requested,
      finished,
      online: !f.control.outage.host,
      pending: !!session?.rotation,
      submissions: f.hostCalls("submitEpoch").length,
      handoffs: turns.filter((turn) => f.control.turns.get(turn.turnId)!.turn.handoff).length,
      turns: turns.length,
      epoch: session?.epoch,
      continuedWithNotes:
        finished && turns.at(-1)!.input.text.includes("Objectives: Keep the owner's format."),
    };
  },
  close: ({ f }: App) => f.close(),
});

export default test<Action, undefined, { desktop: typeof desktop }>({
  id: "agent-epoch-refresh",
  maxSteps: 14,
  concurrency: 2,
  hosts: { desktop },
  choices({ snapshots: { desktop } }): Choice<Action>[] {
    const choices = [choice<Action>({ op: "sync" })];
    if (!desktop.requested) choices.push(choice<Action>({ op: "settings" }));
    if (!desktop.online) choices.push(choice<Action>({ op: "restart" }));
    if (desktop.changed && desktop.online && !desktop.requested)
      choices.push(choice<Action>({ op: "message" }));
    if (desktop.handoffs === 1 && !desktop.finished) choices.push(choice<Action>({ op: "finish" }));
    return choices;
  },
  act(w, action) {
    w.hosts.desktop.send(action);
  },
  check(w) {
    const { changed, online, pending, submissions, requested, finished, handoffs, turns } =
      w.snapshots.desktop;
    assert(submissions <= 1, "one-handoff-per-epoch");
    if (changed && !finished) assert(pending, "settings-request-rotation");
    if (online) assert(submissions === 1, "sync-marks-handoff");
    if (!requested) assert(turns === 1 && handoffs === 0, "idle-settings-cost-zero-turns");
    if (requested && !finished)
      assert(turns === 2 && handoffs === 1, "new-work-waits-for-one-handoff");
    if (finished) {
      assert(turns === 3 && handoffs === 1, "work-resumes-once");
      assert(w.snapshots.desktop.epoch === 1, "fresh-epoch");
      assert(w.snapshots.desktop.continuedWithNotes, "handoff-notes-preserved");
    }
  },
});
