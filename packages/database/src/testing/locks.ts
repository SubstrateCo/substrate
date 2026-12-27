import type { DatabaseExecutor, Transaction } from "../core/executor";
import { testDatabase } from "./database/connection";
import { sql } from "drizzle-orm";

/** Start the competing request while the winning change is still invisible to other sessions. */
export async function raceCommit<Winner, T>(
  change: (tx: Transaction) => Promise<Winner>,
  compete: () => Promise<T>,
) {
  let pending!: Promise<T>;
  await testDatabase.transaction(async (tx) => {
    await change(tx);
    const holder = await backendOf(tx);
    pending = compete();
    if (!(await untilBlockedBy(holder, pending)))
      throw new Error("The competing request did not block or finish before the deadline.");
  });
  return pending;
}

/** The backend of a transaction, so a test can wait for statements that its locks block. */
export async function backendOf(tx: DatabaseExecutor) {
  const [row] = await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
  return row!.pid;
}

/**
 * Waits until each pending call either waits for a lock or has settled because it needed none.
 * A call may wait behind another pending call instead of the `holder` that keeps them all back,
 * so every lock wait in the test database counts once the holder blocks one of them.
 */
export async function untilBlockedBy(holder: number, ...pending: Promise<unknown>[]) {
  let settled = 0;
  for (const call of pending)
    void call.then(
      () => settled++,
      () => settled++,
    );
  const deadline = Date.now() + 2_000;
  while (Date.now() < deadline) {
    const [row] = await testDatabase.execute<{ blocked: number }>(sql`
      SELECT count(*)::int AS blocked FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'
        AND EXISTS (SELECT 1 FROM pg_stat_activity
          WHERE datname = current_database() AND ${holder} = ANY (pg_blocking_pids(pid)))
    `);
    if (row!.blocked + settled >= pending.length) return true;
    await Bun.sleep(5);
  }
  return false;
}
