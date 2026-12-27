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
    await untilBlockedBy(holder, pending);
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
 * so follow only the blocking chain rooted at this holder.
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
      WITH RECURSIVE blocked(pid) AS (
        SELECT ${holder}::int
        UNION
        SELECT a.pid FROM pg_stat_activity a JOIN blocked b ON b.pid = ANY(pg_blocking_pids(a.pid))
        WHERE a.datname = current_database() AND a.wait_event_type = 'Lock'
      )
      SELECT (count(*) - 1)::int AS blocked FROM blocked
    `);
    if (row!.blocked + settled >= pending.length) return;
    await Bun.sleep(5);
  }
  throw new Error(
    `Competing requests did not block behind backend ${holder} or finish before the deadline.`,
  );
}
