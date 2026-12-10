import type { ContextTargetType } from "@substrate/contracts/context/input";
import type { ReferenceEntityKind } from "@substrate/contracts/messaging/references";

import { actors } from "../../../core/actors/schema";
import { entities } from "../../../core/entities/schema";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { messageReferences } from "../../../core/text/references";
import { AccessDeniedError, ValidationError } from "../../../errors";
import {
  liveAgentMember,
  liveApprovedParticipant,
  mentionablePerson,
} from "../../messaging/access";
import { recordFollowed } from "../../messaging/record-following";
import {
  messagingConversations,
  messagingMessages,
  messagingParticipants,
} from "../../messaging/schema";
import { threadFollowed } from "../../messaging/threads/following";
import { notify } from "../../notifications/effects";
import { notificationWorkspacePreferences } from "../../notifications/preferences/preferences.schema";
import { messageEntityReferences } from "../schema";
import { contextTargetsOf } from "../target-page";
import { checkMessagingReferences } from "./messaging-references";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";

type ReferencedRecord = { entityId: string; entityType: ContextTargetType; accessEntityId: string };

export async function applyMessageEffects(
  ctx: RepositoryContext,
  scope: SessionIdentity,
  message: typeof messagingMessages.$inferSelect,
  conversation: Pick<
    typeof messagingConversations.$inferSelect,
    "organizationId" | "kind" | "subjectEntityId"
  >,
  options: { delivery?: boolean; seenBy?: string[] } = {},
): Promise<{
  referenced: boolean;
  work: ReferencedRecord[];
  notified: { organizationId: string; actorId: string }[];
  referencedAgentIds: string[];
}> {
  const { db } = ctx;
  const { organizationId: conversationOrganizationId } = conversation;
  const work: ReferencedRecord[] = [];
  if (message.deletedAt) return { referenced: false, work, notified: [], referencedAgentIds: [] };
  const recipients = new Map<string, "mention" | "reply" | "message">();
  const personIds: string[] = [];
  const agentIds: string[] = [];
  const referencedAgentIds: string[] = [];
  const recordReferences: { id: string; kind: ReferenceEntityKind }[] = [];
  const messagingReferences: { id: string; kind: "channel" | "thread" }[] = [];
  for (const reference of messageReferences(message.body)) {
    if (reference.kind === "channel" || reference.kind === "thread")
      messagingReferences.push({ id: reference.id, kind: reference.kind });
    else if (reference.kind === "person") personIds.push(reference.id);
    else if (reference.kind === "agent") agentIds.push(reference.id);
    else recordReferences.push({ id: reference.id, kind: reference.kind });
  }
  await checkMessagingReferences(db, scope, conversationOrganizationId, messagingReferences);
  let referenced = messagingReferences.length > 0;
  if (agentIds.length) {
    const members = await db
      .select({ id: messagingParticipants.actorEntityId, agentId: actors.userAgentId })
      .from(messagingParticipants)
      .innerJoin(actors, eq(actors.entityId, messagingParticipants.actorEntityId))
      .innerJoin(
        entities,
        and(
          eq(entities.entityId, actors.entityId),
          eq(entities.organizationId, actors.organizationId),
        ),
      )
      .where(
        and(
          liveAgentMember(message.conversationId),
          inArray(messagingParticipants.actorEntityId, agentIds),
          isNull(entities.deletedAt),
        ),
      );
    if (members.length !== agentIds.length)
      throw new ValidationError("Add the agent to this conversation before you mention it.");
    for (const member of members) if (member.agentId) referencedAgentIds.push(member.agentId);
  }
  if (personIds.length) {
    const people = await db
      .select({ userId: sql<string>`${actors.userId}` })
      .from(actors)
      .innerJoin(
        entities,
        and(
          eq(entities.entityId, actors.entityId),
          eq(entities.organizationId, actors.organizationId),
        ),
      )
      .innerJoin(messagingConversations, eq(messagingConversations.id, message.conversationId))
      .where(and(inArray(actors.entityId, personIds), mentionablePerson(db, scope.organizationId)));
    if (people.length !== personIds.length) throw new AccessDeniedError();
    for (const person of people) recipients.set(person.userId, "mention");
  }
  if (recordReferences.length) {
    if (conversationOrganizationId !== scope.organizationId) throw new AccessDeniedError();
    // A mention may name any linkable record the author can open, of an app that is on.
    const targets = await contextTargetsOf(
      ctx,
      recordReferences.map((reference) => reference.id),
    );
    for (const reference of recordReferences) {
      const target = targets.get(reference.id);
      if (target?.entityType !== reference.kind) throw new AccessDeniedError();
      work.push({
        entityId: reference.id,
        entityType: target.entityType,
        accessEntityId: target.location ?? reference.id,
      });
    }
    await db
      .insert(messageEntityReferences)
      .values(
        recordReferences.map((reference) => ({
          organizationId: scope.organizationId,
          conversationId: message.conversationId,
          messageId: message.id,
          entityId: reference.id,
          entityType: reference.kind,
          purpose: "mention" as const,
          createdByActorEntityId: ctx.scope.actorEntityId,
        })),
      )
      .onConflictDoNothing();
    referenced = true;
  }
  if (options.delivery === false) return { referenced, work, notified: [], referencedAgentIds };
  const discussion = conversation.kind === "discussion";
  if (discussion && conversation.subjectEntityId) {
    // A record discussion notifies the record's followers. notify() keeps only the people who
    // can read the record.
    const followers = await db
      .select({ userId: actors.userId })
      .from(actors)
      .where(
        and(
          eq(actors.organizationId, conversationOrganizationId),
          eq(actors.type, "human"),
          recordFollowed(
            db,
            { entityId: conversation.subjectEntityId, conversationId: message.conversationId },
            actors.entityId,
          ),
        ),
      );
    for (const person of followers)
      if (person.userId && !recipients.has(person.userId)) recipients.set(person.userId, "reply");
  }
  if (message.threadId && !discussion) {
    // Live members who follow the thread get its replies, by the rule unread counts use.
    const followers = await db
      .selectDistinct({ userId: actors.userId })
      .from(messagingParticipants)
      .innerJoin(actors, eq(actors.entityId, messagingParticipants.actorEntityId))
      .where(
        and(
          eq(messagingParticipants.conversationId, message.conversationId),
          isNull(messagingParticipants.leftAt),
          threadFollowed(
            db,
            {
              conversationId: message.conversationId,
              threadId: message.threadId,
              kind: conversation.kind,
            },
            messagingParticipants.actorEntityId,
          ),
        ),
      );
    for (const follower of followers)
      if (follower.userId && !recipients.has(follower.userId))
        recipients.set(follower.userId, "reply");
  }
  const channel = conversation.kind === "channel";
  // Thread replies reach only the thread's followers.
  const ordinaryRecipients =
    discussion || message.threadId
      ? []
      : await db
          .selectDistinct({ userId: actors.userId })
          .from(messagingParticipants)
          .innerJoin(actors, eq(actors.entityId, messagingParticipants.actorEntityId))
          .innerJoin(
            messagingConversations,
            eq(messagingConversations.id, messagingParticipants.conversationId),
          )
          .leftJoin(
            notificationWorkspacePreferences,
            and(
              eq(notificationWorkspacePreferences.organizationId, actors.organizationId),
              eq(notificationWorkspacePreferences.userId, actors.userId),
            ),
          )
          .where(
            and(
              eq(messagingConversations.id, message.conversationId),
              channel
                ? sql`coalesce(${messagingParticipants.notificationLevel}, ${notificationWorkspacePreferences.channels}) = 'all'`
                : inArray(messagingConversations.kind, ["dm", "agent_dm", "group"]),
              eq(actors.type, "human"),
              liveApprovedParticipant(db),
            ),
          );
  for (const person of ordinaryRecipients)
    if (person.userId && !recipients.has(person.userId)) recipients.set(person.userId, "message");
  if (!scope.actorEntityId) recipients.delete(scope.userId);
  if (!recipients.size) return { referenced, work, notified: [], referencedAgentIds };
  const notified = await notify(
    ctx,
    (["mention", "reply", "message"] as const).map((kind) => ({
      kind,
      recipients: [...recipients].flatMap(([userId, recipientKind]) =>
        recipientKind === kind ? [{ userId }] : [],
      ),
    })),
    {
      messageId: message.id,
      conversationId: message.conversationId,
      conversationOrganizationId,
      eventKey: message.id,
    },
    { seenBy: options.seenBy },
  );
  return { referenced, work, notified, referencedAgentIds };
}
