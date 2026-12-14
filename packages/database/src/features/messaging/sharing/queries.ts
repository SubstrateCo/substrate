import { memberPicture } from "../../../core/actors/joined-profile";
import { actors } from "../../../core/actors/schema";
import { user } from "../../../core/authentication/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { member, organization } from "../../../core/organizations/schema";
import type { SessionIdentity } from "../../../core/session/identity";
import type { ResolvedWorkspace } from "../../../core/session/workspace";
import { AccessDeniedError } from "../../../errors";
import { conversationName } from "../channel-record";
import { viewerOf } from "../policy";
import { messagingConversations, messagingParticipants } from "../schema";
import { messagingConnections, messagingSharingEvents } from "../sharing.schema";
import { checkSharingManager } from "./access";
import { describeSharedConversations } from "./shared-conversations";
import { and, desc, eq, exists, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";

/** The channel is shared with at least one partner organization. */
function sharedOutside(db: DatabaseExecutor) {
  return exists(
    db
      .select({ id: messagingConnections.conversationId })
      .from(messagingConnections)
      .where(
        and(
          eq(messagingConnections.conversationId, messagingConversations.id),
          isNull(messagingConnections.disconnectedAt),
        ),
      ),
  );
}

export function sharingQueries(
  db: DatabaseExecutor,
  scope: SessionIdentity,
  resolved: ResolvedWorkspace,
) {
  return {
    async list(conversationId: string) {
      const [conversation] = await db
        .select()
        .from(messagingConversations)
        .where(eq(messagingConversations.id, conversationId));
      if (!conversation) throw new AccessDeniedError();
      await checkSharingManager(db, scope, conversation, viewerOf(scope, resolved.admin));
      const host = conversation.organizationId === scope.organizationId;
      const connections = await db
        .select({
          organizationId: messagingConnections.organizationId,
          name: organization.name,
          disconnectedAt: messagingConnections.disconnectedAt,
        })
        .from(messagingConnections)
        .innerJoin(organization, eq(organization.id, messagingConnections.organizationId))
        .where(
          and(
            eq(messagingConnections.conversationId, conversationId),
            host ? undefined : eq(messagingConnections.organizationId, scope.organizationId),
          ),
        );
      const participants = await db
        .select({
          actorId: actors.entityId,
          image: memberPicture(),
          name: user.name,
          organizationId: messagingParticipants.organizationId,
        })
        .from(messagingParticipants)
        .innerJoin(actors, eq(actors.entityId, messagingParticipants.actorEntityId))
        .innerJoin(user, eq(user.id, actors.userId))
        .leftJoin(
          member,
          and(eq(member.userId, actors.userId), eq(member.organizationId, scope.organizationId)),
        )
        .where(
          and(
            eq(messagingParticipants.conversationId, conversationId),
            ne(messagingParticipants.organizationId, conversation.organizationId),
            isNull(messagingParticipants.leftAt),
            isNotNull(messagingParticipants.consentedAt),
            host ? undefined : eq(messagingParticipants.organizationId, scope.organizationId),
          ),
        );
      const events = await db
        .select({
          id: messagingSharingEvents.id,
          action: messagingSharingEvents.action,
          userName: user.name,
          createdAt: messagingSharingEvents.createdAt,
        })
        .from(messagingSharingEvents)
        .innerJoin(user, eq(user.id, messagingSharingEvents.userId))
        .where(
          and(
            eq(messagingSharingEvents.conversationId, conversationId),
            host ? undefined : eq(messagingSharingEvents.organizationId, scope.organizationId),
          ),
        )
        .orderBy(desc(messagingSharingEvents.createdAt))
        .limit(30);
      return { connections, participants, events, host, kind: conversation.kind };
    },
    async listConversations() {
      const { admin } = resolved;
      const rows = await db
        .select({
          id: messagingConversations.id,
          name: conversationName(),
          kind: messagingConversations.kind,
          hostOrganizationId: messagingConversations.organizationId,
        })
        .from(messagingConversations)
        .where(
          and(
            eq(messagingConversations.kind, "channel"),
            or(
              and(
                eq(messagingConversations.organizationId, scope.organizationId),
                eq(messagingConversations.createdBy, scope.userId),
                sharedOutside(db),
              ),
              admin
                ? inArray(
                    messagingConversations.id,
                    db
                      .select({ id: messagingConnections.conversationId })
                      .from(messagingConnections)
                      .where(
                        and(
                          eq(messagingConnections.organizationId, scope.organizationId),
                          isNull(messagingConnections.disconnectedAt),
                        ),
                      ),
                  )
                : undefined,
            ),
          ),
        )
        .orderBy(desc(messagingConversations.createdAt));
      return describeSharedConversations(db, scope, admin, rows);
    },
  };
}
