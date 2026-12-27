import { sessionKeys } from "@substrate/contracts/agent-work";

import { agentTurns } from "../../../../schema";
import { hostFixture } from "../../../../testing/agent-work/host";
import { freshDatabase } from "../../../../testing/database/database";
import { automaticBurst, refillMs, reserveAutomaticStart } from "../../admission/device-budget";
import { startTurn } from "../lifecycle/lifecycle";
import { assert, choice, host, test } from "@anomaly/tear/mbt";

async function open() {
  const f = await freshDatabase();
  const { db } = f;
  const x = await hostFixture(f);
  const at = new Date("2030-01-01T00:00:00Z");
  const ids = [];
  for (const agent of [x.agent, await x.sibling("Second")]) {
    const session = await x.session({ kind: "dm", key: sessionKeys.dm(x.dm.id) }, agent);
    const item = await x.item(session, { source: "epoch", fromEpoch: 0 }, { availableAt: at });
    await x.item(
      session,
      {
        source: "routine",
        routineId: crypto.randomUUID(),
        revision: 1,
        scheduledAt: at.toISOString(),
      },
      { availableAt: at },
    );
    ids.push(item.id);
  }
  for (let i = 1; i < automaticBurst; i++) await reserveAutomaticStart(db, x.identity.deviceId, at);
  return { db, x, at, ids, starting: new Set<number>() };
}

type Action = { op: "claim" | "refill" } | { op: "start"; index: number };
type Snapshot = { statuses: string[]; cancelled: number };
const device = host<Awaited<ReturnType<typeof open>>, Action, null, Snapshot>({
  open,
  async act({ x, at, ids, starting }, action) {
    if (action.op === "start") {
      // Like the host executor, start each leased attempt at most once at a time.
      if (starting.has(action.index)) return null;
      starting.add(action.index);
      try {
        const item = await x.itemRow(ids[action.index]!);
        if ((await x.turnRow(item.turnId!)).status !== "assigned") return null;
        await x.run((tx) =>
          startTurn(tx, x.identity, item.turnId!, { attempt: 1, droppedItemIds: [] }, at),
        );
      } finally {
        starting.delete(action.index);
      }
    } else if (action.op === "refill") {
      const due = new Date(+at + refillMs);
      for (const { turn } of await x.claim({}, due))
        await x.run((tx) =>
          startTurn(tx, x.identity, turn.id, { attempt: 1, droppedItemIds: [] }, due),
        );
    } else {
      await x.claim({}, at);
    }
    return null;
  },
  async observe({ db, x, ids }) {
    const turns = await db.select().from(agentTurns);
    const items = await x.items();
    const statuses = ids.map((id) => {
      const item = items.find((row) => row.id === id)!;
      const turn = turns.find((turn) => turn.id === item.turnId);
      return turn && !turn.handoff ? "wrong-turn" : (turn?.status ?? item.status);
    });
    return { statuses, cancelled: turns.filter((turn) => turn.status === "cancelled").length };
  },
});

export default test<Action, { refilled: boolean }, { device: typeof device }>({
  id: "handoff-start-budget",
  hosts: { device },
  concurrency: 2,
  maxSteps: 8,
  state: () => ({ refilled: false }),
  choices({ snapshots: { device } }) {
    const starts = device.statuses.flatMap((status, index) =>
      status === "assigned" ? [choice<Action>({ op: "start", index })] : [],
    );
    if (starts.length) return [...starts, choice<Action>({ op: "claim" })];
    if (!device.statuses.includes("pending")) return [];
    return [choice<Action>({ op: device.statuses.includes("running") ? "refill" : "claim" })];
  },
  act(w, action) {
    if (action.op === "refill") w.state.refilled = true;
    w.hosts.device.send(action);
  },
  check(w) {
    const { statuses, cancelled } = w.snapshots.device;
    if (w.step > 0)
      assert(
        statuses.some((s) => s !== "pending"),
        "claim-makes-progress",
      );
    if (w.state.refilled)
      assert(
        statuses.every((s) => s === "running"),
        "drain-on-refill",
      );
    else assert(statuses.filter((s) => s !== "pending").length <= 1, "one-remaining-start");
    assert(
      statuses.every((s) => ["pending", "assigned", "running"].includes(s)),
      "handoff-retained",
    );
    assert(cancelled === 0, "no-wasted-handoff");
  },
});
