import { memberPicture } from "../../../core/actors/joined-profile";
import { actors } from "../../../core/actors/schema";
import { user } from "../../../core/authentication/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { member, organization } from "../../../core/organizations/schema";
import type { SessionIdentity } from "../../../core/session/identity";
import type { ResolvedWorkspace } from "../../../core/session/workspace";
import { AccessDeniedError } from "../../../errors";
import { visibleConversations } from "../access";
import { viewerOf } from "../policy";
import { messagingConversations, messagingParticipants } from "../schema";
import {
  messagingConnections,
  messagingInvitations,
  messagingSharingEvents,
} from "../sharing.schema";
import { checkSharingManager } from "./access";
import { describeSharedConversations } from "./shared-conversations";
import { and, desc, eq, exists, gt, inArray, isNull, ne, or, sql } from "drizzle-orm";

/**
 * A hosted conversation is shared while a partner is connected, an invitation is pending, or a
 * partner person must still accept. These are the facts that give a listed row its status.
 */
function sharedOutside(db: DatabaseExecutor) {
  return or(
    exists(
      db
        .select({ id: messagingConnections.conversationId })
        .from(messagingConnections)
        .where(
          and(
            eq(messagingConnections.conversationId, messagingConversations.id),
            isNull(messagingConnections.disconnectedAt),
          ),
        ),
    ),
    exists(
      db
        .select({ id: messagingInvitations.id })
        .from(messagingInvitations)
        .where(
          and(
            eq(messagingInvitations.conversationId, messagingConversations.id),
            eq(messagingInvitations.status, "pending"),
            gt(messagingInvitations.expiresAt, new Date()),
          ),
        ),
    ),
    exists(
      db
        .select({ id: messagingParticipants.conversationId })
        .from(messagingParticipants)
        .where(
          and(
            eq(messagingParticipants.conversationId, messagingConversations.id),
            ne(messagingParticipants.organizationId, messagingConversations.organizationId),
            isNull(messagingParticipants.leftAt),
            isNull(messagingParticipants.consentedAt),
          ),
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
      const invitations = await db
        .select({
          id: messagingInvitations.id,
          email: messagingInvitations.email,
          delivery: messagingInvitations.delivery,
          status: messagingInvitations.status,
          expiresAt: messagingInvitations.expiresAt,
          deliveredAt: messagingInvitations.deliveredAt,
          deliveryAttempts: messagingInvitations.deliveryAttempts,
          senderOrganizationId: messagingInvitations.senderOrganizationId,
        })
        .from(messagingInvitations)
        .where(
          and(
            eq(messagingInvitations.conversationId, conversationId),
            host ? undefined : eq(messagingInvitations.senderOrganizationId, scope.organizationId),
          ),
        )
        .orderBy(desc(messagingInvitations.createdAt))
        .limit(100);
      const participants = await db
        .select({
          actorId: actors.entityId,
          image: memberPicture(),
          name: user.name,
          organizationId: messagingParticipants.organizationId,
          consentedAt: messagingParticipants.consentedAt,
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
      return { connections, invitations, participants, events, host, kind: conversation.kind };
    },
    async listConversations() {
      const { admin } = resolved;
      const rows = await db
        .select({
          id: messagingConversations.id,
          name: messagingConversations.name,
          kind: messagingConversations.kind,
          hostOrganizationId: messagingConversations.organizationId,
        })
        .from(messagingConversations)
        .where(
          and(
            ne(messagingConversations.kind, "agent_dm"),
            or(
              and(
                eq(messagingConversations.organizationId, scope.organizationId),
                eq(messagingConversations.createdBy, scope.userId),
                admin ? undefined : ne(messagingConversations.kind, "channel"),
                sharedOutside(db),
              ),
              admin
                ? and(
                    ne(messagingConversations.kind, "dm"),
                    inArray(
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
                    ),
                  )
                : undefined,
              and(
                eq(messagingConversations.kind, "dm"),
                ne(messagingConversations.organizationId, scope.organizationId),
                visibleConversations(db, scope),
              ),
            ),
          ),
        )
        .orderBy(desc(messagingConversations.createdAt));
      return describeSharedConversations(db, scope, admin, rows);
    },
    async inbox() {
      const { admin } = resolved;
      return db
        .select({
          id: messagingInvitations.id,
          conversationId: messagingInvitations.conversationId,
          email: messagingInvitations.email,
          purpose: messagingInvitations.purpose,
          expiresAt: messagingInvitations.expiresAt,
          name: messagingConversations.name,
        })
        .from(messagingInvitations)
        .innerJoin(
          messagingConversations,
          eq(messagingConversations.id, messagingInvitations.conversationId),
        )
        .where(
          and(
            eq(messagingInvitations.status, "pending"),
            gt(messagingInvitations.expiresAt, new Date()),
            or(
              eq(messagingInvitations.recipientUserId, scope.userId),
              and(
                isNull(messagingInvitations.recipientUserId),
                eq(
                  messagingInvitations.email,
                  sql`(select ${user.email} from ${user} where ${user.id} = ${scope.userId})`,
                ),
              ),
              admin
                ? and(
                    eq(messagingInvitations.targetOrganizationId, scope.organizationId),
                    eq(messagingInvitations.purpose, "organization"),
                  )
                : undefined,
            ),
          ),
        );
    },
  };
}
