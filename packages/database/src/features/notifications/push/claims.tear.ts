import { freshDatabase } from "../../../testing/database/database";
import { notifications } from "../schema";
import { claimPushes, finishPush, pushAttemptLimit } from "./push";
import { choice, expect, host, test } from "@anomaly/tear/mbt";
import { eq, isNotNull, sql } from "drizzle-orm";

type Action = { op: "race" | "expire" | "finish" | "retryFirst" };
type Snapshot = { attempt: number; pending: boolean; due: boolean };
type State = Snapshot & { leased: boolean };

async function open() {
  const f = await freshDatabase();
  const alice = f.messaging("alice");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  await alice.sendMessage(dm.id, "Check delivery");
  const [first] = await claimPushes(f.db);
  if (!first) throw new Error("Missing initial push");
  return { db: f.db, first, current: first };
}

const queue = host<Awaited<ReturnType<typeof open>>, Action, number[], Snapshot>({
  open,
  async act(app, { op }) {
    const { db, first, current } = app;
    if (op === "race") {
      const claims = (await Promise.all([claimPushes(db), claimPushes(db)])).flat();
      if (claims.length) app.current = claims[0]!;
      return claims.map((claim) => claim.attempt);
    }
    if (op === "expire")
      await db
        .update(notifications)
        .set({ pushDueAt: sql`now()` })
        .where(isNotNull(notifications.pushDueAt));
    else if (op === "finish") await finishPush(db, current, false);
    else await finishPush(db, first, true);
    return [];
  },
  async observe({ db, first }) {
    const [row] = await db
      .select({
        attempt: notifications.pushAttempts,
        pending: sql<boolean>`${notifications.pushDueAt} IS NOT NULL`,
        due: sql<boolean>`coalesce(${notifications.pushDueAt} <= now(), false)`,
      })
      .from(notifications)
      .where(eq(notifications.id, first.id));
    return row!;
  },
});

export default test<Action, State, { queue: typeof queue }>({
  id: "push-claim-ownership",
  hosts: { queue },
  maxSteps: 12,
  state: () => ({ attempt: 1, pending: true, due: false, leased: true }),
  choices: () =>
    (["race", "expire", "finish", "retryFirst"] as const).map((op) => choice<Action>({ op })),
  act(w, action) {
    w.hosts.queue.send(action);
  },
  reply({ state }, { action }, claims) {
    if (action.op === "expire") {
      state.due = state.pending;
      state.leased = false;
    }
    if (action.op === "finish" && state.leased) state.pending = state.leased = false;
    if (action.op === "retryFirst" && state.attempt === 1) state.leased = false;
    if (action.op === "race") {
      const expected = [];
      if (state.due) {
        if (state.attempt === pushAttemptLimit) state.pending = false;
        else expected.push(++state.attempt);
        state.leased = state.pending;
        state.due = false;
      }
      expect(claims, "one-claim-per-due-attempt").toEqual(expected);
    }
  },
  check({ snapshots, state }) {
    const { attempt, pending, due } = state;
    expect(snapshots.queue, "stale-retry-cannot-reopen-settled-push").toEqual({
      attempt,
      pending,
      due,
    });
  },
});
