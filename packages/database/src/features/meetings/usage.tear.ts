import { createMeetingUsageStore } from "../../../../../.railway/functions/meeting-usage";
import { freshDatabase } from "../../testing/database/database";
import { testDatabaseURL } from "../../testing/database/environment";
import { meetingUsageSources } from "./usage.schema";
import { choice, expect, host, test } from "@anomaly/tear/mbt";
import { SQL } from "bun";

async function open() {
  const { db } = await freshDatabase();
  const sql = new SQL(testDatabaseURL(), { max: 2 });
  const claims: string[] = [];
  return { db, sql, store: createMeetingUsageStore(sql), claims };
}

type Action = { key: "original" | "rotated" };
const collector = host<Awaited<ReturnType<typeof open>>, Action, null, boolean>({
  open,
  async act({ store, claims }, { key }) {
    try {
      const claim = await store.claim(
        { appId: "app", accountId: "account", turnKeyId: key },
        "2026-12-07",
        new Date("2026-12-09T00:00:00Z"),
      );
      if (claim) claims.push(claim.leaseId);
    } catch (error) {
      if (!(error instanceof Error && error.message === "Meeting usage source conflict."))
        throw error;
    }
    return null;
  },
  async observe({ db, claims }) {
    const rows = await db.select().from(meetingUsageSources);
    return rows.length === 1 && claims.length === 1 && rows[0]!.leaseId === claims[0];
  },
  async close({ sql }) {
    await sql.close();
  },
});

export default test<Action, null, { collector: typeof collector }>({
  id: "meeting-usage-single-app-owner",
  hosts: { collector },
  concurrency: 2,
  maxSteps: 4,
  state: () => null,
  choices: () => [choice<Action>({ key: "original" }), choice<Action>({ key: "rotated" })],
  act(w, action) {
    w.hosts.collector.send(action);
  },
  check({ step, snapshots }) {
    if (step) expect(snapshots.collector, "one-lease-per-app").toEqual(true);
  },
});
