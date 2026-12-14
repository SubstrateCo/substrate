import { actors } from "../../core/actors/schema";
import { billingOpen } from "../../core/billing/access";
import { connectedOrganizations } from "../../core/connections/access";
import { organizationConnections } from "../../core/connections/schema";
import { entities } from "../../core/entities/schema";
import type { DatabaseExecutor } from "../../core/executor";
import { member, organization } from "../../core/organizations/schema";
import { humanWorkspaceContexts } from "../../core/session/workspace";
import { liveApprovedParticipant } from "./access";
import { activeChannel, conversationName } from "./channel-record";
import { messagingConversations, messagingMessages, messagingParticipants } from "./schema";
import { messagingConnections } from "./sharing.schema";
import { and, asc, desc, eq, exists, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

/** Account-wide destinations, not an active-workspace read. No membership or actor is provisioned. */
export async function recentShareChannels(db: DatabaseExecutor, userId: string) {
  const workspaces = await humanWorkspaceContexts(db, userId);
  const now = new Date();
  const eligible = [...workspaces].flatMap(([id, workspace]) =>
    workspace && billingOpen(workspace.billing, now) ? [id] : [],
  );
  if (!eligible.length) return [];

  const actorEntity = alias(entities, "recent_share_actor_entity");
  // Probe each current participant's own messages, rather than loading conversation histories.
  const latest = db
    .select({ createdAt: messagingMessages.createdAt })
    .from(messagingMessages)
    .where(
      and(
        eq(messagingMessages.conversationId, messagingParticipants.conversationId),
        eq(messagingMessages.authorActorEntityId, actors.entityId),
        eq(messagingMessages.authorOrganizationId, actors.organizationId),
        isNull(messagingMessages.deletedAt),
      ),
    )
    .orderBy(desc(messagingMessages.createdAt), desc(messagingMessages.id))
    .limit(1)
    .as("recent_share_message");
  const shared = exists(
    db
      .select({ id: messagingConnections.conversationId })
      .from(messagingConnections)
      .innerJoin(
        organizationConnections,
        connectedOrganizations(
          messagingConversations.organizationId,
          messagingConnections.organizationId,
        ),
      )
      .where(
        and(
          eq(messagingConnections.conversationId, messagingConversations.id),
          isNull(messagingConnections.disconnectedAt),
        ),
      ),
  );

  return db
    .select({
      organizationId: organization.id,
      organizationName: organization.name,
      conversationId: messagingConversations.id,
      name: sql<string>`coalesce(${conversationName()}, 'Channel')`,
      private: messagingConversations.private,
      external: sql<boolean>`${or(ne(messagingConversations.organizationId, organization.id), shared)}`,
      lastSentAt: latest.createdAt,
    })
    .from(actors)
    .innerJoin(
      member,
      and(eq(member.userId, actors.userId), eq(member.organizationId, actors.organizationId)),
    )
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .innerJoin(
      actorEntity,
      and(
        eq(actorEntity.entityId, actors.entityId),
        eq(actorEntity.organizationId, actors.organizationId),
      ),
    )
    .innerJoin(
      messagingParticipants,
      and(
        eq(messagingParticipants.actorEntityId, actors.entityId),
        eq(messagingParticipants.organizationId, organization.id),
      ),
    )
    .innerJoin(
      messagingConversations,
      eq(messagingConversations.id, messagingParticipants.conversationId),
    )
    .innerJoinLateral(latest, sql`true`)
    .where(
      and(
        eq(actors.userId, userId),
        eq(actors.type, "human"),
        isNull(actors.disabledAt),
        isNull(actorEntity.deletedAt),
        inArray(organization.id, eligible),
        eq(messagingConversations.kind, "channel"),
        activeChannel(),
        liveApprovedParticipant(db),
      ),
    )
    .orderBy(desc(latest.createdAt), asc(organization.id), asc(messagingConversations.id))
    .limit(8);
}
