import type { DatabaseExecutor } from "../../core/executor";
import { meetingUsageSessions } from "./usage.schema";
import { and, inArray, isNull } from "drizzle-orm";

/** Organization deletion also releases a partner's sessions outside normal media cleanup. */
export async function endMeetingUsageSessions(db: DatabaseExecutor, sessionIds: string[]) {
  if (!sessionIds.length) return;
  await db
    .update(meetingUsageSessions)
    .set({ endedAt: new Date() })
    .where(
      and(
        inArray(meetingUsageSessions.sessionId, sessionIds),
        isNull(meetingUsageSessions.endedAt),
      ),
    );
}
