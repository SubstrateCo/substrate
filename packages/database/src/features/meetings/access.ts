import { activeActorCondition } from "../../core/actors/access";
import { actorDisplayName } from "../../core/actors/display-name";
import { actors } from "../../core/actors/schema";
import { user } from "../../core/authentication/schema";
import { connectedOrganizations } from "../../core/connections/access";
import { organizationConnections } from "../../core/connections/schema";
import { entities } from "../../core/entities/schema";
import type { DatabaseExecutor } from "../../core/executor";
import { liveApprovedParticipant } from "../messaging/access";
import { messagingConversations, messagingParticipants } from "../messaging/schema";
import { and, eq, exists, isNull, or } from "drizzle-orm";

/** Channel consent is necessary but does not replace global organization approval. */
export function meetingMembers(db: DatabaseExecutor, conversationId: string) {
  return db
    .select({
      actorId: actors.entityId,
      organizationId: actors.organizationId,
      userId: actors.userId,
      displayName: actorDisplayName(),
    })
    .from(messagingConversations)
    .innerJoin(
      messagingParticipants,
      eq(messagingParticipants.conversationId, messagingConversations.id),
    )
    .innerJoin(
      actors,
      and(
        eq(actors.entityId, messagingParticipants.actorEntityId),
        eq(actors.organizationId, messagingParticipants.organizationId),
      ),
    )
    .innerJoin(
      entities,
      and(
        eq(entities.entityId, actors.entityId),
        eq(entities.organizationId, actors.organizationId),
      ),
    )
    .innerJoin(user, eq(user.id, actors.userId))
    .where(
      and(
        eq(messagingConversations.id, conversationId),
        eq(messagingConversations.kind, "channel"),
        eq(messagingConversations.private, true),
        eq(actors.type, "human"),
        eq(user.emailVerified, true),
        activeActorCondition(),
        isNull(entities.deletedAt),
        liveApprovedParticipant(db),
        or(
          eq(actors.organizationId, messagingConversations.organizationId),
          exists(
            db
              .select({ id: organizationConnections.id })
              .from(organizationConnections)
              .where(
                connectedOrganizations(
                  messagingConversations.organizationId,
                  actors.organizationId,
                ),
              ),
          ),
        ),
      ),
    );
}
