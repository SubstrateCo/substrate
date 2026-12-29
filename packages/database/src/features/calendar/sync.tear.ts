import { calendars } from "../../schema";
import { connectCalendar } from "../../testing/calendar";
import { freshDatabase } from "../../testing/database/database";
import { claimCalendarSync, commitCalendarSync, failCalendarSync } from "./sync";
import { assert, choice, host, test } from "@anomaly/tear/mbt";

async function open() {
  const { db, orgA } = await freshDatabase();
  await connectCalendar(db, { userId: "alice", organizationId: orgA });
  const start = new Date(Date.now() + 1000);
  const now = new Date(+start + 1000);
  const old = await claimCalendarSync(db, { now: start, leaseMs: 1000 });
  const current = await claimCalendarSync(db, { now, leaseMs: 1000 });
  const winners: string[] = [];
  return { db, now, old: old.result!, current: current.result!, winners };
}

type Action = { lease: "old" | "current"; outcome: "success" | "retry" };
type Snapshot = { winners: string[]; cursor: string | null; error: string | null };

const calendar = host<Awaited<ReturnType<typeof open>>, Action, null, Snapshot>({
  open,
  async act(state, { lease, outcome }) {
    const { db, now } = state;
    const claim = state[lease];
    const write =
      outcome === "success"
        ? await commitCalendarSync(db, {
            claim,
            now,
            result: { fullSync: true, events: [], cancelledEventIds: [], nextCursor: lease },
          })
        : await failCalendarSync(db, { claim, now, outcome, errorCode: lease });
    if (write.result.committed) state.winners.push(`${lease}:${outcome}`);
    return null;
  },
  async observe({ db, winners }) {
    const [row] = await db.select().from(calendars);
    return { winners: [...winners], cursor: row!.syncCursor, error: row!.syncErrorCode };
  },
});

export default test<Action, { attempted: boolean }, { calendar: typeof calendar }>({
  id: "calendar-lease-takeover",
  hosts: { calendar },
  concurrency: 2,
  maxSteps: 5,
  state: () => ({ attempted: false }),
  choices: () =>
    (["old", "current"] as const).flatMap((lease) => [
      choice<Action>({ lease, outcome: "success" }),
      choice<Action>({ lease, outcome: "retry" }),
    ]),
  act(w, action) {
    if (action.lease === "current") w.state.attempted = true;
    w.hosts.calendar.send(action);
  },
  check(w) {
    const { winners, cursor, error } = w.snapshots.calendar;
    assert(winners.length === Number(w.state.attempted), "one-current-write");
    assert(cursor === (winners[0] === "current:success" ? "current" : null), "only-current-cursor");
    assert(error === (winners[0] === "current:retry" ? "current" : null), "only-current-error");
  },
});
