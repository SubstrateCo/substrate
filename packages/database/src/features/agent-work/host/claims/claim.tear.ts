import { inboxLaneAgingMs, sessionKeys } from "@substrate/contracts/agent-work";

import { agentWorkItems, userAgents } from "../../../../schema";
import { hostFixture, soon } from "../../../../testing/agent-work/host";
import { freshDatabase } from "../../../../testing/database/database";
import { claimTurns } from "./claim";
import { choice, expect, host, test } from "@anomaly/tear/mbt";
import { eq } from "drizzle-orm";

async function open() {
  const f = await freshDatabase();
  const x = await hostFixture(f);
  await f.db
    .update(userAgents)
    .set({ maxConcurrentTurns: 1 })
    .where(eq(userAgents.id, x.agent.agentId));
  await x.alice.sendMessage(x.dm.id, "Direct request");
  const now = soon();
  for (let index = 0; index < 3; index++) {
    const id = crypto.randomUUID();
    const session = await x.session({ key: sessionKeys.routine(id), kind: "routine" });
    const availableAt = new Date(+now - inboxLaneAgingMs + index);
    await x.item(
      session,
      { source: "routine", routineId: id, revision: 1, scheduledAt: availableAt.toISOString() },
      { availableAt },
    );
  }
  return { x, now, db: f.db, items: await x.items() };
}

type Action = { aged: boolean; busy: number };

const claims = host<Awaited<ReturnType<typeof open>>, Action, number, number[]>({
  open,
  async act({ db, x, now, items }, action) {
    // Roll back each probe so every ordering competes over the same queue.
    const rollback = new Error("rollback");
    let winner = -1;
    try {
      await x.run(async (tx) => {
        const turns = await claimTurns(
          tx,
          x.identity,
          { busySessionIds: [items[action.busy]!.sessionId] },
          new Date(+now + (action.aged ? inboxLaneAgingMs + 3 : 0)),
        );
        expect(turns.length, "one-slot").toEqual(1);
        winner = items.findIndex((item) => item.id === turns[0]!.items[0]!.id);
        const free = await db
          .select({ id: agentWorkItems.id })
          .from(agentWorkItems)
          .for("update", { skipLocked: true });
        expect(free.length, "only-the-winning-item-is-locked").toEqual(3);
        throw rollback;
      });
    } catch (error) {
      if (error !== rollback) throw error;
    }
    return winner;
  },
  async observe({ x, items }) {
    const queue = await x.items();
    return queue
      .filter((item) => item.status === "pending" && !item.turnId)
      .map((item) => items.findIndex((original) => original.id === item.id));
  },
});

export default test<Action, null, { claims: typeof claims }>({
  id: "claim-priority-and-locks",
  hosts: { claims },
  maxSteps: 4,
  state: () => null,
  choices: () =>
    [false, true].flatMap((aged) => [0, 1, 2, 3].map((busy) => choice({ aged, busy }))),
  act(w, action) {
    w.hosts.claims.send(action);
  },
  reply(_, { action }, winner) {
    const order = action.aged ? [0, 1, 2, 3] : [3, 0, 1, 2];
    expect(winner, "oldest-eligible-in-highest-lane").toEqual(order.find((i) => i !== action.busy));
  },
  check({ snapshots }) {
    expect(snapshots.claims, "rollback-preserves-queue").toEqual([0, 1, 2, 3]);
  },
});
