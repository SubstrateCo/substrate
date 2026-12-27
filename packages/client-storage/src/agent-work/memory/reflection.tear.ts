import { AgentWorkStore } from "../store.ts";
import { openTestStore } from "../test-support.ts";
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";

type Action = { op: "complete"; position: number; org: string } | { op: "reopen" };
const organizations = ["a", "b"];
const storage = host({
  async open() {
    const fixture = await openTestStore();
    return { fixture, store: fixture.store, expected: new Map<string, number>() };
  },
  async act(app, action: Action) {
    if (action.op === "reopen") {
      if (app.store !== app.fixture.store) app.store.close();
      app.store = await AgentWorkStore.open(app.fixture.path);
    } else {
      const { org, position } = action;
      await app.store.memoryReflections.completed(org, "agent", String(position), position);
      app.expected.set(org, Math.max(position, app.expected.get(org) ?? 0));
    }
    return null;
  },
  async observe(app) {
    const rows = [];
    for (const org of organizations) {
      const row = await app.store.memoryReflections.get(org, "agent");
      rows.push({ through: Number(row?.through ?? 0), expected: app.expected.get(org) ?? 0 });
    }
    return rows;
  },
  async close(app) {
    if (app.store !== app.fixture.store) app.store.close();
    await app.fixture.cleanup();
  },
});

export default test<Action, undefined, { storage: typeof storage }>({
  id: "reflection-high-water",
  maxSteps: 10,
  hosts: { storage },
  choices(): Choice<Action>[] {
    return [
      choice<Action>({ op: "reopen" }, 2),
      ...organizations.flatMap((org) =>
        [9, 10, 20, 100].map((position) => choice<Action>({ op: "complete", org, position })),
      ),
    ];
  },
  act(w, action) {
    w.hosts.storage.send(action);
  },
  check(w) {
    for (const row of w.snapshots.storage)
      assert(row.through === row.expected, "maximum-completed-position-per-organization");
  },
});
