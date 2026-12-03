import type { meetingHeartbeatInput } from "@substrate/contracts/meetings";

import type { DatabaseExecutor } from "../../core/executor";
import type { SessionIdentity } from "../../core/session/identity";
import { createRepositories } from "../../repositories";
import { sql } from "drizzle-orm";
import type { z } from "zod";

/** Hold one call write until the competing mutation reaches its guarded write. */
export async function withCompetingMeetingHeartbeat<T>(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  heartbeat: z.output<typeof meetingHeartbeatInput>,
  mutate: () => Promise<T>,
) {
  const host = await createRepositories(db).forSession(identity);
  const held = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const competingHeartbeat = host.transaction(async (repositories) => {
    await repositories.meetings.heartbeat(heartbeat);
    held.resolve();
    await release.promise;
  });
  await held.promise;
  const mutation = Promise.allSettled([mutate()]);
  let contended = false;
  try {
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const [state] = await db.execute<{ waiting: boolean }>(sql`
        SELECT EXISTS (
          SELECT 1 FROM pg_stat_activity
          WHERE datname = current_database() AND pid <> pg_backend_pid()
            AND wait_event_type = 'Lock'
            AND query LIKE 'update "meeting_calls" set "version"%'
        ) AS waiting
      `);
      if (state?.waiting) {
        contended = true;
        break;
      }
    }
  } finally {
    release.resolve();
  }
  await competingHeartbeat;
  if (!contended) throw new Error("The mutation did not overlap the guarded heartbeat write.");
  const [result] = await mutation;
  if (result.status === "rejected") throw result.reason;
  return result.value;
}
