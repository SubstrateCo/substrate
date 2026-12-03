import type { DatabaseExecutor } from "../../core/executor";
import { ValidationError } from "../../errors";
import { meetingCalls, meetingEndpoints } from "./schema";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";

export type MessageMeeting = {
  id: string;
  threadId: string;
  scopeThreadId?: string;
  startedAt: string;
  endedAt: string | null;
  participantCount: number;
};

export async function messageMeetings(
  db: DatabaseExecutor,
  messageIds: string[],
): Promise<Map<string, { meeting?: MessageMeeting }>> {
  if (!messageIds.length) return new Map<string, { meeting: MessageMeeting }>();
  const rows = await db
    .select({
      call: meetingCalls,
      participantCount: sql<number>`count(distinct ${meetingEndpoints.actorEntityId})::int`,
    })
    .from(meetingCalls)
    .leftJoin(
      meetingEndpoints,
      and(
        eq(meetingEndpoints.callId, meetingCalls.id),
        isNull(meetingEndpoints.endedAt),
        sql`${meetingEndpoints.heartbeatAt} > now() - interval '20 seconds'`,
      ),
    )
    .where(inArray(meetingCalls.messageId, messageIds))
    .groupBy(meetingCalls.id);
  return new Map(
    rows.flatMap(({ call, participantCount }) =>
      call.messageId && call.threadId
        ? [
            [
              call.messageId,
              {
                meeting: {
                  id: call.id,
                  threadId: call.threadId,
                  scopeThreadId: call.scopeThreadId ?? undefined,
                  startedAt: call.startedAt.toISOString(),
                  endedAt: call.endedAt?.toISOString() ?? null,
                  participantCount: call.endedAt ? 0 : participantCount,
                },
              },
            ] as const,
          ]
        : [],
    ),
  );
}

export async function requireMutableMeetingMessages(db: DatabaseExecutor, ids: string[]) {
  const [call] = await db
    .select({ id: meetingCalls.id })
    .from(meetingCalls)
    .where(or(inArray(meetingCalls.messageId, ids), inArray(meetingCalls.threadId, ids)))
    .limit(1);
  if (call) throw new ValidationError("Call messages and their chat roots cannot be changed.");
}
