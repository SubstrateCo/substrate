import { freshDatabase } from "../../testing/database/database";
import { deletionSchedule, deletionStep, type DeletionRow } from "./deletion";
import { organizationBilling } from "./schema";
import { expect, g, generated, host, test } from "@anomaly/tear/mbt";

const hour = 3_600_000;
const now = new Date("2026-12-07T12:00:00Z");
const at = (hours: number) => new Date(+now + hours * hour);

type Action = {
  op: "compare";
  age: number;
  paid: number;
  notice: number;
  warningAge: number;
  lease: number;
  otherAge: number;
};

const schedule = host<Awaited<ReturnType<typeof freshDatabase>>, Action, null, null>({
  open: freshDatabase,
  async act({ db, orgA, orgB }, action) {
    const lock = at(-action.age);
    const row: DeletionRow = {
      organizationId: orgA,
      trialEndsAt: at(-1000),
      everPaid: action.paid === 1,
      subscriptionEndedAt: lock,
      subscriptionStatus: "canceled",
      complimentary: false,
      complimentaryUntil: null,
      notifiedLockAt: [null, at(-1000), lock, lock][action.notice]!,
      finalWarningSentAt: action.notice === 3 ? at(-action.warningAge) : null,
      deletionLeaseUntil: action.lease > 0 ? at(action.lease) : null,
    };
    const other: DeletionRow = {
      ...row,
      organizationId: orgB,
      trialEndsAt: at(-action.otherAge),
      subscriptionEndedAt: null,
      notifiedLockAt: null,
      finalWarningSentAt: null,
      deletionLeaseUntil: null,
    };
    await db.delete(organizationBilling);
    await db.insert(organizationBilling).values([row, other]);
    // Compare SQL selection with ranking the full set by the application policy.
    const expected = [row, other]
      .map((facts) => ({ organizationId: facts.organizationId, step: deletionStep(facts, now)! }))
      .sort((a, b) => +a.step.at - +b.step.at || a.organizationId.localeCompare(b.organizationId));
    const actual = await deletionSchedule(db, now, hour, 1);
    expect(
      actual.map((entry) => entry.organizationId),
      "earliest-deadline-wins",
    ).toEqual([expected[0]!.organizationId]);
    return null;
  },
  observe: () => null,
});

export default test<Action, undefined, { schedule: typeof schedule }>({
  id: "billing-deletion-deadlines",
  hosts: { schedule },
  maxSteps: 12,
  choices: () => [
    generated(
      "compare",
      g.object({
        op: "compare",
        age: g.int(0, 800),
        paid: g.int(0, 1),
        notice: g.int(0, 3),
        warningAge: g.int(0, 96),
        lease: g.int(-48, 48),
        otherAge: g.int(-1, 160),
      }),
    ),
  ],
  act(w, action) {
    w.hosts.schedule.send(action);
  },
});
