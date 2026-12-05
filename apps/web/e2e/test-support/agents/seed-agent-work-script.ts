// Runs under Bun outside the browser tests, like the calendar fixture: it writes agent-work rows
// straight to the dedicated E2E database where the HTTP path would only wait on timers or repeat
// one request per row.
import { createDatabase } from "../../../../../packages/database/src/client";
import { fireRoutines } from "../../../../../packages/database/src/features/agent-work/routines/scheduler";
import { z } from "zod";

const connectionString =
  process.env.E2E_DATABASE_URL ??
  "postgres://substrate_e2e:substrate_e2e@localhost:5434/substrate_e2e_test";
const url = new URL(connectionString);
if (
  process.env.NODE_ENV !== "test" ||
  !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
  !url.pathname.endsWith("_e2e_test")
)
  throw new Error("Agent-work fixtures require a local E2E database and NODE_ENV=test.");

const { clone, fire } = z
  .object({
    clone: z.array(z.object({ turnId: z.uuid(), count: z.number().int().positive() })).default([]),
    fire: z.array(z.uuid()).default([]),
  })
  .parse(JSON.parse(process.argv[2] ?? "{}"));
const { db, close } = createDatabase({ connectionString, maxConnections: 1 });
try {
  if (clone.length) {
    const columns = (
      await db.$client<{ column_name: string }[]>`SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'agent_turns'
        AND column_name NOT IN ('id', 'created_at')`
    ).map(({ column_name }) => `"${column_name}"`);
    // Copies a finished turn as older history rows, one millisecond apart, without sources.
    for (const { turnId, count } of clone) {
      const inserted = await db.$client.unsafe(
        `INSERT INTO agent_turns (${columns.join(", ")}, created_at)
         SELECT ${columns.map((column) => `turn.${column}`).join(", ")},
           turn.created_at - make_interval(secs => copy / 1000.0)
         FROM agent_turns turn, generate_series(1, $2::int) copy
         WHERE turn.id = $1::uuid
           AND turn.status NOT IN ('assigned', 'running', 'waiting', 'stopping')`,
        [turnId, count],
      );
      if (inserted.count !== count) throw new Error(`Turn ${turnId} is not a finished turn.`);
    }
  }
  if (fire.length) {
    // Makes the routines due now and runs the server's own scheduler step, instead of waiting for
    // the next cron minute and the server's 30-second scheduler timer.
    await db.$client`UPDATE agent_routines SET next_fire_at = now() - interval '1 second'
      WHERE id = ANY(${fire}::uuid[])`;
    await fireRoutines(db);
  }
} finally {
  await close();
}
