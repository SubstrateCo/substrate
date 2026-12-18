import type { ConversationCallSummary } from "@substrate/contracts/meetings";

import type { DatabaseExecutor } from "../../core/executor";
import type { SessionIdentity } from "../../core/session/identity";
import { visibleConversations } from "../messaging/access";
import { messagingConversations } from "../messaging/schema";
import { meetingMembers } from "./access";
import { meetingCalls, meetingEndpoints } from "./schema";
import { and, asc, eq, gt, isNull, lte, sql } from "drizzle-orm";

/** One read, no media state, and at most three identity rows per accessible conversation. */
export async function conversationCallSummaries(
  db: DatabaseExecutor,
  identity: SessionIdentity,
): Promise<ConversationCallSummary[]> {
  const members = meetingMembers(db, undefined).as("meeting_members");
  const people = db.$with("call_people").as(
    db
      .selectDistinct({
        conversationId: messagingConversations.id,
        actorId: members.actorId,
        name: members.displayName,
        image: members.image,
      })
      .from(meetingCalls)
      .innerJoin(messagingConversations, eq(messagingConversations.id, meetingCalls.conversationId))
      .innerJoin(meetingEndpoints, eq(meetingEndpoints.callId, meetingCalls.id))
      .innerJoin(
        members,
        and(
          eq(members.conversationId, messagingConversations.id),
          eq(members.actorId, meetingEndpoints.actorEntityId),
          eq(members.organizationId, meetingEndpoints.actorOrganizationId),
        ),
      )
      .where(
        and(
          isNull(meetingCalls.endedAt),
          isNull(meetingEndpoints.endedAt),
          gt(meetingEndpoints.heartbeatAt, sql`now() - interval '20 seconds'`),
          visibleConversations(db, identity),
        ),
      ),
  );
  const ranked = db.$with("ranked_call_people").as(
    db
      .select({
        conversationId: people.conversationId,
        actorId: people.actorId,
        name: people.name,
        image: people.image,
        participantCount: sql<number>`count(*) OVER (PARTITION BY ${people.conversationId})`
          .mapWith(Number)
          .as("participant_count"),
        position: sql<number>`row_number() OVER (
          PARTITION BY ${people.conversationId} ORDER BY ${people.actorId})`.as("position"),
      })
      .from(people),
  );
  const rows = await db
    .with(people, ranked)
    .select()
    .from(ranked)
    .where(lte(ranked.position, 3))
    .orderBy(asc(ranked.conversationId), asc(ranked.position));
  const summaries = new Map<string, ConversationCallSummary>();
  for (const { conversationId, actorId, name, image, participantCount } of rows) {
    let summary = summaries.get(conversationId);
    if (!summary) {
      summary = { conversationId, participantCount, participants: [] };
      summaries.set(conversationId, summary);
    }
    summary.participants.push({ actorId, name, image });
  }
  return [...summaries.values()];
}
