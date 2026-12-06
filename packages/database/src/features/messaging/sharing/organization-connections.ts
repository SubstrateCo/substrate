import { realtimeKeys } from "@substrate/contracts/realtime";

import { claimConnection, requireConnectionAdmin } from "../../../core/connections/access";
import { organizationConnections } from "../../../core/connections/schema";
import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { withRemovalHints } from "../../realtime/routing";
import { claimConversation } from "../access";
import { endParticipation } from "../conversations/members";
import { messagingConversations, messagingParticipants } from "../schema";
import { messagingConnections } from "../sharing.schema";
import { hintPartnerReaders, recordSharingEvents, requireSharingManager } from "./access";
import { and, asc, eq, isNotNull, or } from "drizzle-orm";

export function organizationSharingOperations(db: DatabaseExecutor, scope: SessionIdentity) {
  return {
    /**
     * Shares a channel with a connected organization at once. The connection already records
     * that both organizations trust each other, so no one on the partner side approves it.
     */
    async shareWithOrganization(conversationId: string, partnerOrganizationId: string) {
      return db.transaction(async (tx) => {
        const conversation = await claimConversation(tx, conversationId);
        await requireSharingManager(tx, scope, conversation);
        if (conversation.organizationId !== scope.organizationId) throw new AccessDeniedError();
        await claimConnection(tx, scope.organizationId, partnerOrganizationId);
        const [shared] = await tx
          .insert(messagingConnections)
          .values({
            conversationId,
            hostOrganizationId: scope.organizationId,
            organizationId: partnerOrganizationId,
          })
          .onConflictDoUpdate({
            target: [messagingConnections.conversationId, messagingConnections.organizationId],
            set: { disconnectedAt: null },
            setWhere: isNotNull(messagingConnections.disconnectedAt),
          })
          .returning();
        if (!shared)
          throw new ValidationError("This channel is already shared with this organization.");
        await recordSharingEvents(tx, scope, conversationId, "shared", [
          { targetOrganizationId: partnerOrganizationId },
        ]);
        const effects = effectsFor(tx);
        // The channel's readers on both sides see its partners in their conversation lists. The
        // host's access does not change.
        effects.hint({
          audience: realtimeKeys.conversation(conversationId),
          domain: "messaging",
          scope: "members",
        });
        // Every member of the partner workspace can now read a public channel. No partner member
        // reads a private channel yet; the partner's admins list it.
        await hintPartnerReaders(tx, conversation, partnerOrganizationId);
        return { shared: true };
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
      return result;
    },
    { domain: "access" },
  );
}
