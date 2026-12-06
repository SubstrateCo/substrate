import type { DatabaseExecutor } from "../../core/executor";
import { ValidationError } from "../../errors";
import { meetingCalls, meetingEndpoints } from "./schema";
import { eq, inArray, or, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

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
      // Ended calls count everyone who took part; live calls count who is present now.
      participantCount: sql<number>`(count(distinct ${meetingEndpoints.actorEntityId}) filter (where ${meetingCalls.endedAt} is not null or (${meetingEndpoints.endedAt} is null and ${meetingEndpoints.heartbeatAt} > now() - interval '20 seconds')))::int`,
    })
    .from(meetingCalls)
    .leftJoin(meetingEndpoints, eq(meetingEndpoints.callId, meetingCalls.id))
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
                  participantCount,
                },
              },
            ] as const,
          ]
        : [],
    ),
  );
}

type StoredMeeting = Omit<MessageMeeting, "scopeThreadId"> & { scopeThreadId: string | null };

/** The call a message starts, as `messageMeetings` shows it, read within the message's statement. */
export function messageMeetingColumn(messageId: AnyPgColumn) {
  return sql<StoredMeeting | null>`(
    select json_build_object('id', ${meetingCalls.id}, 'threadId', ${meetingCalls.threadId},
      'scopeThreadId', ${meetingCalls.scopeThreadId}, 'startedAt', ${meetingCalls.startedAt},
      'endedAt', ${meetingCalls.endedAt},
      'participantCount', (
        select count(distinct ${meetingEndpoints.actorEntityId})::int from ${meetingEndpoints}
        where ${meetingEndpoints.callId} = ${meetingCalls.id} and (${meetingCalls.endedAt} is not null
          or (${meetingEndpoints.endedAt} is null
            and ${meetingEndpoints.heartbeatAt} > now() - interval '20 seconds'))
      ))
    from ${meetingCalls}
    where ${meetingCalls.messageId} = ${messageId} and ${meetingCalls.threadId} is not null
  )`;
}

export function messageMeeting(stored: StoredMeeting): MessageMeeting {
  return {
    ...stored,
    scopeThreadId: stored.scopeThreadId ?? undefined,
    startedAt: new Date(stored.startedAt).toISOString(),
    endedAt: stored.endedAt && new Date(stored.endedAt).toISOString(),
  };
}

export async function requireMutableMeetingMessages(db: DatabaseExecutor, ids: string[]) {
  const [call] = await db
    .select({ id: meetingCalls.id })
    .from(meetingCalls)
    .where(or(inArray(meetingCalls.messageId, ids), inArray(meetingCalls.threadId, ids)))
    .limit(1);
  if (call) throw new ValidationError("Call messages and their chat roots cannot be changed.");
}
