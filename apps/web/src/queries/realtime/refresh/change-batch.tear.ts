import { createChangeBatch, type BatchedChanges } from "./change-batch";
import { choice, expect, host, test } from "@anomaly/tear/mbt";

const active = { queryKey: ["tasks", "a"] };
const stale = { ...active, refetchType: "none" as const };
const other = { queryKey: ["tasks", "b"] };
const hints = {
  route: { targets: [active], at: 2 },
  activity: { targets: [stale], at: 1 },
  update: { targets: [active, other], at: 3 },
};
type Hint = keyof typeof hints;
type Action = { op: Hint | "take" };

function distinct(pending: readonly Hint[]) {
  return new Set(pending.flatMap((op): BatchedChanges["targets"] => hints[op].targets));
}

const batch = host({
  open: createChangeBatch,
  act(app: ReturnType<typeof createChangeBatch>, { op }: Action) {
    if (op === "take") return app.take();
    const { targets, at } = hints[op];
    app.add(structuredClone(targets), at, op === "route");
    return null;
  },
  observe: (app) => ({ size: app.size }),
});

export default test<Action, Hint[], { batch: typeof batch }>({
  id: "realtime-change-batch",
  hosts: { batch },
  maxSteps: 10,
  state: () => [],
  choices: () =>
    (["route", "activity", "update", "take"] as const).map((op) =>
      choice<Action>({ op }, op === "take" ? 2 : 1),
    ),
  act(w, action) {
    if (action.op !== "take") w.state.push(action.op);
    w.hosts.batch.send(action);
  },
  reply(w, sent, result) {
    if (sent.action.op !== "take") return;
    const pending = w.state.splice(0);
    expect(result, "coalesced-hints").toEqual({
      targets: [...distinct(pending)],
      route: pending.includes("route"),
      since: pending.length ? Math.max(...pending.map((op) => hints[op].at)) : undefined,
    });
  },
  check(w) {
    expect(w.snapshots.batch.size, "pending-target-count").toEqual(distinct(w.state).size);
  },
});
