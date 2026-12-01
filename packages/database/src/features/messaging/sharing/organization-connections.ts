import { sharingInvitationMachine } from "@substrate/contracts/messaging/sharing";

import {
  claimConnection,
  connectionMemberEmails,
  connectionPartnerEmail,
  requireConnectionAdmin,
} from "../../../core/connections/access";
import { organizationConnections } from "../../../core/connections/schema";
import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { sharingInvitationHints, withRemovalHints } from "../../realtime/routing";
import { claimConversation } from "../access";
import { endParticipation } from "../conversations/members";
import { messagingConversations, messagingParticipants } from "../schema";
import { messagingConnections, messagingInvitations } from "../sharing.schema";
import { recordSharingEvents, requireSharingManager } from "./access";
import { and, asc, eq, gt, inArray, isNull, or } from "drizzle-orm";

export function organizationSharingOperations(db: DatabaseExecutor, scope: SessionIdentity) {
  return {
    async shareWithOrganization(
      conversationId: string,
      partnerOrganizationId: string,
      shareHistory: boolean,
    ) {
      return db.transaction(async (tx) => {
        const conversation = await claimConversation(tx, conversationId);
        await requireSharingManager(tx, scope, conversation);
        if (conversation.kind !== "channel" || conversation.organizationId !== scope.organizationId)
          throw new AccessDeniedError();
        if (!shareHistory)
          throw new ValidationError("Confirm that the full channel history will be shared.");
        await claimConnection(tx, scope.organizationId, partnerOrganizationId);
        const [existing] = await tx
          .select()
          .from(messagingConnections)
          .where(
            and(
              eq(messagingConnections.conversationId, conversationId),
              eq(messagingConnections.organizationId, partnerOrganizationId),
              isNull(messagingConnections.disconnectedAt),
            ),
          );
        if (existing)
          throw new ValidationError("This channel is already shared with this organization.");
        const [pending] = await tx
          .select()
          .from(messagingInvitations)
          .where(
            and(
              eq(messagingInvitations.conversationId, conversationId),
              eq(messagingInvitations.targetOrganizationId, partnerOrganizationId),
              eq(messagingInvitations.status, "pending"),
              gt(messagingInvitations.expiresAt, new Date()),
            ),
          );
        if (pending)
          throw new ValidationError("This organization already has a pending channel request.");
        const email = await connectionPartnerEmail(tx, partnerOrganizationId);
        if (!email) throw new ValidationError("This organization has no available admin.");
        const [invite] = await tx
          .insert(messagingInvitations)
          .values({
            conversationId,
            hostOrganizationId: scope.organizationId,
            senderOrganizationId: scope.organizationId,
            inviterId: scope.userId,
            email,
            purpose: "organization",
            targetOrganizationId: partnerOrganizationId,
            delivery: "in-app",
            expiresAt: new Date(Date.now() + 7 * 86_400_000),
          })
          .returning();
        await recordSharingEvents(tx, scope, conversationId, "invited", [
          { invitationId: invite!.id, targetOrganizationId: partnerOrganizationId },
        ]);
        for (const hint of await sharingInvitationHints(tx, invite!)) effectsFor(tx).hint(hint);
        return { id: invite!.id };
      });
    },
  };
}

/** Composition calls this around the core disconnect, inside the same transaction. */
export async function disconnectOrganizationMessaging<T>(
  db: DatabaseExecutor,
  scope: SessionIdentity,
  connectionId: string,
  disconnect: () => Promise<T>,
) {
  await requireConnectionAdmin(db, scope);
  const [connection] = await db
    .select()
    .from(organizationConnections)
    .where(
      and(
        eq(organizationConnections.id, connectionId),
        eq(organizationConnections.approval, "active"),
        or(
          eq(organizationConnections.organizationId, scope.organizationId),
          eq(organizationConnections.partnerOrganizationId, scope.organizationId),
        ),
      ),
    );
  if (!connection) throw new AccessDeniedError();
  const a = connection.organizationId;
  const b = connection.partnerOrganizationId;
  const conversations = await db
    .select({
      id: messagingConversations.id,
      organizationId: messagingConversations.organizationId,
    })
    .from(messagingConversations)
    .innerJoin(
      messagingConnections,
      eq(messagingConnections.conversationId, messagingConversations.id),
    )
    .where(
      and(
        eq(messagingConnections.connectionOrganizationId, a),
        eq(messagingConnections.connectionPartnerOrganizationId, b),
      ),
    )
    .orderBy(asc(messagingConversations.id));
  return withRemovalHints(
    db,
    conversations,
    async () => {
      const result = await disconnect();
      const shares = await db
        .update(messagingConnections)
        .set({ disconnectedAt: new Date() })
        .where(
          and(
            eq(messagingConnections.connectionOrganizationId, a),
            eq(messagingConnections.connectionPartnerOrganizationId, b),
          ),
        )
        .returning();
      for (const share of shares)
        await endParticipation(
          db,
          and(
            eq(messagingParticipants.conversationId, share.conversationId),
            eq(messagingParticipants.organizationId, share.organizationId),
          ),
        );
      await db
        .update(messagingInvitations)
        .set({ status: sharingInvitationMachine.events.revoke.to })
        .where(
          and(
            inArray(messagingInvitations.status, sharingInvitationMachine.from("revoke")),
            or(
              and(
                eq(messagingInvitations.hostOrganizationId, a),
                or(
                  eq(messagingInvitations.targetOrganizationId, b),
                  eq(messagingInvitations.senderOrganizationId, b),
                  and(
                    isNull(messagingInvitations.targetOrganizationId),
                    inArray(messagingInvitations.email, connectionMemberEmails(db, b)),
                  ),
                ),
              ),
              and(
                eq(messagingInvitations.hostOrganizationId, b),
                or(
                  eq(messagingInvitations.targetOrganizationId, a),
                  eq(messagingInvitations.senderOrganizationId, a),
                  and(
                    isNull(messagingInvitations.targetOrganizationId),
                    inArray(messagingInvitations.email, connectionMemberEmails(db, a)),
                  ),
                ),
              ),
            ),
          ),
        );
      return result;
    },
    { domain: "access" },
  );
}
