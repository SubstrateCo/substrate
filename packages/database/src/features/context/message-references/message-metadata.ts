import { taskStatusLabels } from "@substrate/contracts/tasks";

import { activeActorCondition } from "../../../core/actors/access";
import { externalAssistants } from "../../../core/actors/external-assistants.schema";
import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { user } from "../../../core/authentication/schema";
import { displayTitle } from "../../../core/entities/header";
import { entities } from "../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { messageReferences } from "../../../core/text/references";
import { liveAgentMember, mentionablePerson, visibleConversations } from "../../messaging/access";
import { agentOwnerUserId } from "../../messaging/agent-owner";
import {
  messagingConversations,
  messagingMessages,
  messagingParticipants,
  messagingReactions,
} from "../../messaging/schema";
import { recordStatus } from "../records/adapters";
import { messageEntityReferences } from "../schema";
import { referenceArchived } from "./reference-archive";
import { and, asc, eq, exists, inArray, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

export async function messageWorkLinks(ctx: RepositoryContext, messageIds: string[]) {
  const work = alias(entities, "work_entity");
  // A child record's container, such as a task's project or a row's table.
  const container = alias(entities, "work_container");
  const child = sql`${work.accessEntityId} <> ${work.entityId}`;
  const rows = await ctx.db
    .select({
      messageId: messageEntityReferences.messageId,
      entityId: messageEntityReferences.entityId,
      entityType: messageEntityReferences.entityType,
      title: displayTitle(work),
      location: sql<string | null>`CASE WHEN ${child} THEN ${container.entityId} END`,
      locationTitle: sql<string | null>`CASE WHEN ${child} THEN ${displayTitle(container)} END`,
      status: recordStatus(work),
      purpose: messageEntityReferences.purpose,
      canRemove: sql<boolean>`(${messagingConversations.subjectEntityId} IS NULL OR
        ${ctx.readable(messagingConversations.subjectEntityId, "comment")})
        AND NOT ${referenceArchived(messageEntityReferences.organizationId, messageEntityReferences.entityId, messagingConversations.subjectEntityId)}
        AND ${messageEntityReferences.purpose} = 'association' AND (
        ${messageEntityReferences.createdByActorEntityId} = ${ctx.scope.actorEntityId} OR
        work_access.level = 'owner'
      )`,
    })
    .from(messageEntityReferences)
    .innerJoin(
      work,
      and(
        eq(work.organizationId, messageEntityReferences.organizationId),
        eq(work.entityId, messageEntityReferences.entityId),
      ),
    )
    .innerJoin(
      container,
      and(
        eq(container.organizationId, work.organizationId),
        eq(container.entityId, work.accessEntityId),
      ),
    )
    .innerJoin(
      messagingMessages,
      and(
        eq(messagingMessages.id, messageEntityReferences.messageId),
        isNull(messagingMessages.deletedAt),
      ),
    )
    .innerJoin(
      messagingConversations,
      eq(messagingConversations.id, messageEntityReferences.conversationId),
    )
    .innerJoin(
      sql`LATERAL (SELECT ${ctx.accessLevel(messageEntityReferences.entityId)} AS level) work_access`,
      sql`work_access.level IS NOT NULL`,
    )
    .where(
      and(
        inArray(messageEntityReferences.messageId, messageIds),
        eq(messageEntityReferences.organizationId, ctx.scope.organizationId),
        eq(messagingConversations.organizationId, ctx.scope.organizationId),
      ),
    )
    .orderBy(asc(messageEntityReferences.createdAt));
  type Link = Omit<(typeof rows)[number], "messageId"> & { statusName: string | null };
  const byMessage = new Map<string, Link[]>();
  for (const { messageId, ...link } of rows) {
    const links = byMessage.get(messageId) ?? [];
    links.push({ ...link, statusName: link.status ? taskStatusLabels[link.status] : null });
    byMessage.set(messageId, links);
  }
  return byMessage;
}

function collectMentions(
  messages: { id: string; body: string; conversationId: string }[],
  kind: "person" | "agent",
) {
  const tokens = new Map<string, Set<string>>();
  const conversationTokens = new Map<string, Set<string>>();
  for (const message of messages) {
    const ids = new Set(
      messageReferences(message.body)
        .filter((item) => item.kind === kind)
        .map((item) => item.id),
    );
    tokens.set(message.id, ids);
    if (!ids.size) continue;
    const combined = conversationTokens.get(message.conversationId) ?? new Set<string>();
    for (const id of ids) combined.add(id);
    conversationTokens.set(message.conversationId, combined);
  }
  return { tokens, conversationTokens };
}

/** Joins each conversation to the actors that its messages mention. */
function mentionedIn(conversationTokens: Map<string, Set<string>>) {
  return or(
    ...[...conversationTokens].map(([conversationId, ids]) =>
      and(eq(messagingConversations.id, conversationId), inArray(actors.entityId, [...ids])),
    ),
  );
}

export async function messagePeople(
  db: DatabaseExecutor,
  scope: SessionIdentity,
  messages: { id: string; body: string; conversationId: string }[],
) {
  const { tokens, conversationTokens } = collectMentions(messages, "person");
  const people = conversationTokens.size
    ? await db
        .select({
          id: actors.entityId,
          name: user.name,
          conversationId: messagingConversations.id,
        })
        .from(actors)
        .innerJoin(user, eq(user.id, actors.userId))
        .innerJoin(entities, eq(entities.entityId, actors.entityId))
        .innerJoin(messagingConversations, mentionedIn(conversationTokens))
        .where(mentionablePerson(db, scope.organizationId))
    : [];
  const peopleByConversation = new Map<string, Map<string, (typeof people)[number]>>();
  for (const person of people) {
    const members =
      peopleByConversation.get(person.conversationId) ?? new Map<string, (typeof people)[number]>();
    members.set(person.id, person);
    peopleByConversation.set(person.conversationId, members);
  }
  return new Map(
    messages.map((message) => [
      message.id,
      [...tokens.get(message.id)!].flatMap((personId) => {
        const person = peopleByConversation.get(message.conversationId)?.get(personId);
        return person ? [{ id: person.id, name: person.name }] : [];
      }),
    ]),
  );
}

/**
 * Mentioned agents, under the rule that resolves a conversation's profiles: the agent wrote or
 * reacted in the conversation, it is a live member of it, or it is an active agent of the viewer's
 * workspace whose owner sees the conversation, and the viewer owns it. Callers authorize every
 * message.
 */
export async function messageAgents(
  db: DatabaseExecutor,
  scope: SessionIdentity,
  messages: { id: string; body: string; conversationId: string }[],
) {
  const { tokens, conversationTokens } = collectMentions(messages, "agent");
  const agents = conversationTokens.size
    ? await db
        .select({
          id: actors.entityId,
          name: sql<string>`coalesce(${userAgents.name}, ${externalAssistants.name}, 'Agent')`,
          conversationId: messagingConversations.id,
        })
        .from(actors)
        .innerJoin(entities, eq(entities.entityId, actors.entityId))
        .leftJoin(userAgents, eq(userAgents.id, actors.userAgentId))
        .leftJoin(externalAssistants, eq(externalAssistants.id, actors.externalAssistantId))
        .innerJoin(messagingConversations, mentionedIn(conversationTokens))
        .where(
          and(
            eq(actors.type, "agent"),
            or(
              exists(
                db
                  .select({ id: messagingReactions.actorEntityId })
                  .from(messagingReactions)
                  .where(
                    and(
                      eq(messagingReactions.conversationId, messagingConversations.id),
                      eq(messagingReactions.actorEntityId, actors.entityId),
                    ),
                  ),
              ),
              exists(
                db
                  .select({ id: messagingMessages.id })
                  .from(messagingMessages)
                  .where(
                    and(
                      eq(messagingMessages.conversationId, messagingConversations.id),
                      eq(messagingMessages.authorActorEntityId, actors.entityId),
                    ),
                  ),
              ),
              and(
                isNull(entities.deletedAt),
                exists(
                  db
                    .select({ id: messagingParticipants.actorEntityId })
                    .from(messagingParticipants)
                    .where(
                      and(
                        liveAgentMember(messagingConversations.id),
                        eq(messagingParticipants.actorEntityId, actors.entityId),
                      ),
                    ),
                ),
              ),
              and(
                eq(actors.organizationId, scope.organizationId),
                eq(agentOwnerUserId(), scope.userId),
                activeActorCondition(),
                isNull(entities.deletedAt),
                visibleConversations(db, {
                  userId: agentOwnerUserId(),
                  organizationId: scope.organizationId,
                }),
              ),
            ),
          ),
        )
    : [];
  const agentsByConversation = new Map<string, Map<string, (typeof agents)[number]>>();
  for (const agent of agents) {
    const found =
      agentsByConversation.get(agent.conversationId) ?? new Map<string, (typeof agents)[number]>();
    found.set(agent.id, agent);
    agentsByConversation.set(agent.conversationId, found);
  }
  return new Map(
    messages.map((message) => [
      message.id,
      [...tokens.get(message.id)!].flatMap((agentId) => {
        const agent = agentsByConversation.get(message.conversationId)?.get(agentId);
        return agent ? [{ id: agent.id, name: agent.name }] : [];
      }),
    ]),
  );
}
