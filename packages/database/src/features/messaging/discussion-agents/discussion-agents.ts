import { realtimeKeys } from "@substrate/contracts/realtime";
import { discussionAgentContainerTypes } from "@substrate/contracts/records";

import { joinedActorAvatar, joinedActorProvider } from "../../../core/actors/avatar";
import { joinActorAccount, joinedActorName } from "../../../core/actors/joined-profile";
import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { effectsFor } from "../../../core/effects";
import { requireUnarchived, unarchivedCondition } from "../../../core/entities/archive";
import { entities } from "../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import type { MessagingReader, MessagingSessionResolver } from "../../../core/session/messaging";
import { AccessDeniedError } from "../../../errors";
import { writeMembers } from "../conversations/members";
import { ownedAgents } from "../conversations/recipients";
import { discussionAgentDefaults } from "../discussion-agents.schema";
import { messagingConversations } from "../schema";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";

function requireContainer(
  ctx: RepositoryContext,
  containerEntityId: string,
  minimum: "view" | "comment",
) {
  return ctx.requireAccess(containerEntityId, minimum, { type: discussionAgentContainerTypes });
}

/**
 * Adds the container's agents to a discussion it just opened. An agent joins only while its owner
 * may comment on the record, the access that adding it by hand needs.
 */
export async function joinContainerAgents(
  ctx: RepositoryContext,
  conversationId: string,
  subject: { entityId: string; accessEntityId: string },
) {
  if (subject.accessEntityId === subject.entityId) return;
  const defaults = await ctx.db
    .select({ actorId: discussionAgentDefaults.agentActorEntityId })
    .from(discussionAgentDefaults)
    .where(
      and(
        eq(discussionAgentDefaults.organizationId, ctx.scope.organizationId),
        eq(discussionAgentDefaults.containerEntityId, subject.accessEntityId),
      ),
    );
  const allowed = await ctx.actorsWithAccess(
    defaults.map((row) => row.actorId),
    subject.entityId,
    "comment",
  );
  if (!allowed.size) return;
  const added = await writeMembers(
    ctx.db,
    conversationId,
    [...allowed].map((entityId) => ({
      entityId,
      type: "agent",
      organizationId: ctx.scope.organizationId,
    })),
    "join",
  );
  if (added.length)
    // Agents joined: readers see it in the discussion's row and members, as for any membership.
    ctx.effects.hint({
      audience: realtimeKeys.conversation(conversationId),
      domain: "messaging",
      scope: "members",
    });
}

export function discussionAgentOperations(
  db: DatabaseExecutor,
  scope: Readonly<SessionIdentity>,
  authenticate: MessagingSessionResolver,
  read: MessagingReader,
) {
  return {
    /** The agents that join the container's discussions. `agentId` is set for the viewer's own. */
    listDiscussionAgents(containerEntityId: string) {
      return read(async (reader) => {
        const { context } = await authenticate(reader);
        await requireContainer(context, containerEntityId, "view");
        return joinActorAccount(
          reader
            .select({
              actorId: actors.entityId,
              name: joinedActorName(),
              avatar: joinedActorAvatar(),
              provider: joinedActorProvider(),
              agentId: sql<
                string | null
              >`case when ${userAgents.userId} = ${scope.userId} then ${userAgents.id} end`,
            })
            .from(discussionAgentDefaults)
            .innerJoin(
              actors,
              and(
                eq(actors.organizationId, discussionAgentDefaults.organizationId),
                eq(actors.entityId, discussionAgentDefaults.agentActorEntityId),
              ),
            )
            .$dynamic(),
        )
          .where(
            and(
              eq(discussionAgentDefaults.organizationId, scope.organizationId),
              eq(discussionAgentDefaults.containerEntityId, containerEntityId),
            ),
          )
          .orderBy(asc(joinedActorName()), asc(actors.entityId));
      });
    },

    /** Adds the owner's agent to the container, and to each open discussion inside it now. */
    async addDiscussionAgent(containerEntityId: string, agentId: string) {
      if (scope.actorEntityId) throw new AccessDeniedError();
      return db.transaction(async (tx) => {
        const { context } = await authenticate(tx);
        const container = await requireContainer(context, containerEntityId, "comment");
        requireUnarchived(container.entity);
        const [agent] = await ownedAgents(tx, scope, [agentId]);
        await tx
          .insert(discussionAgentDefaults)
          .values({
            organizationId: scope.organizationId,
            containerEntityId,
            agentActorEntityId: agent!.entityId,
          })
          .onConflictDoNothing();
        const discussions = await tx
          .select({ id: messagingConversations.id })
          .from(messagingConversations)
          .innerJoin(
            entities,
            and(
              eq(entities.organizationId, messagingConversations.organizationId),
              eq(entities.entityId, messagingConversations.subjectEntityId),
            ),
          )
          .where(
            and(
              eq(entities.organizationId, scope.organizationId),
              eq(entities.accessEntityId, containerEntityId),
              isNull(entities.deletedAt),
              unarchivedCondition(scope.organizationId, entities.entityId),
            ),
          );
        for (const { id } of discussions)
          if ((await writeMembers(tx, id, [agent!], "join")).length)
            effectsFor(tx).hint({
              audience: realtimeKeys.conversation(id),
              domain: "messaging",
              scope: "members",
            });
        return { actorId: agent!.entityId };
      });
    },

    /** Stops the owner's agent from joining new discussions. It stays in the ones it joined. */
    async removeDiscussionAgent(containerEntityId: string, agentActorId: string) {
      if (scope.actorEntityId) throw new AccessDeniedError();
      return db.transaction(async (tx) => {
        await authenticate(tx);
        const removed = await tx
          .delete(discussionAgentDefaults)
          .where(
            and(
              eq(discussionAgentDefaults.organizationId, scope.organizationId),
              eq(discussionAgentDefaults.containerEntityId, containerEntityId),
              eq(discussionAgentDefaults.agentActorEntityId, agentActorId),
              inArray(
                discussionAgentDefaults.agentActorEntityId,
                tx
                  .select({ id: actors.entityId })
                  .from(actors)
                  .innerJoin(userAgents, eq(userAgents.id, actors.userAgentId))
                  .where(eq(userAgents.userId, scope.userId)),
              ),
            ),
          )
          .returning({ id: discussionAgentDefaults.id });
        if (!removed.length) throw new AccessDeniedError();
        return { removed: true };
      });
    },
  };
}
