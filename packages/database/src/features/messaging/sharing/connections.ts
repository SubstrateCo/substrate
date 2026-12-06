import { actors } from "../../../core/actors/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import { AccessDeniedError } from "../../../errors";
import { revokeMeetingParticipation } from "../../meetings/repository";
import { withRemovalHints } from "../../realtime/routing";
import { claimConversation } from "../access";
import { endParticipation } from "../conversations/members";
import { partnerTargetAllowed } from "../policy";
import { messagingConversations, messagingParticipants } from "../schema";
import { messagingConnections } from "../sharing.schema";
import { hintPartnerReaders, requireSharingManager, recordSharingEvents } from "./access";
import { and, eq, inArray, ne, asc } from "drizzle-orm";

export function connectionOperations(db: DatabaseExecutor, scope: SessionIdentity) {
  return {
    async disconnect(conversationId: string, partnerOrganizationId: string) {
      return db.transaction(async (tx) => {
        const conversation = await claimConversation(tx, conversationId);
        const viewer = await requireSharingManager(tx, scope, conversation);
        if (!partnerTargetAllowed(conversation, viewer, partnerOrganizationId))
          throw new AccessDeniedError();
        await withRemovalHints(
          tx,
          [conversation],
          async () => {
            await tx
              .update(messagingConnections)
              .set({ disconnectedAt: new Date() })
              .where(
                and(
                  eq(messagingConnections.conversationId, conversationId),
                  eq(messagingConnections.organizationId, partnerOrganizationId),
                ),
              );
            await endParticipation(
              tx,
              and(
                eq(messagingParticipants.conversationId, conversationId),
                eq(messagingParticipants.organizationId, partnerOrganizationId),
              ),
            );
          },
          {
            domain: "access",
            leaving: eq(messagingParticipants.organizationId, partnerOrganizationId),
          },
        );
        await recordSharingEvents(tx, scope, conversationId, "disconnected", [
          { targetOrganizationId: partnerOrganizationId },
        ]);
        // The host keeps its access. Every partner member loses a public channel; a private one
        // leaves only its partner participants, hinted above, and the partner admins' lists.
        await hintPartnerReaders(tx, conversation, partnerOrganizationId);
        return {
          disconnected: true,
        };
      });
    },
    async remove(conversationId: string, actorId: string) {
      return db.transaction(async (tx) => {
        const conversation = await claimConversation(tx, conversationId);
        const viewer = await requireSharingManager(tx, scope, conversation);
        const [participant] = await tx
          .select()
          .from(messagingParticipants)
          .where(
            and(
              eq(messagingParticipants.conversationId, conversationId),
              eq(messagingParticipants.actorEntityId, actorId),
            ),
          );
        if (!participant || !partnerTargetAllowed(conversation, viewer, participant.organizationId))
          throw new AccessDeniedError();
        await withRemovalHints(
          tx,
          [conversation],
          () =>
            endParticipation(
              tx,
              and(
                eq(messagingParticipants.conversationId, conversationId),
                eq(messagingParticipants.actorEntityId, actorId),
              ),
            ),
          {
            domain: "access",
            leaving: eq(messagingParticipants.actorEntityId, actorId),
          },
        );
        await recordSharingEvents(tx, scope, conversationId, "removed", [
          { targetOrganizationId: participant.organizationId },
        ]);
        return {
          removed: true,
        };
      });
    },
  };
}

export async function clearMembershipSharingInTransaction(
  tx: DatabaseExecutor,
  userId: string,
  organizationId: string,
) {
  const people = await tx
    .select({ id: actors.entityId })
    .from(actors)
    .where(and(eq(actors.userId, userId), eq(actors.organizationId, organizationId)));
  for (const person of people) await revokeMeetingParticipation(tx, person.id);
  const conversations = await tx
    .select({
      id: messagingConversations.id,
      organizationId: messagingConversations.organizationId,
    })
    .from(messagingConversations)
    .where(
      and(
        ne(messagingConversations.organizationId, organizationId),
        inArray(
          messagingConversations.id,
          tx
            .select({ id: messagingParticipants.conversationId })
            .from(messagingParticipants)
            .innerJoin(actors, eq(actors.entityId, messagingParticipants.actorEntityId))
            .where(and(eq(actors.userId, userId), eq(actors.organizationId, organizationId))),
        ),
      ),
    )
    .orderBy(asc(messagingConversations.id));
  const ids = conversations.map((row) => row.id);
  await withRemovalHints(
    tx,
    conversations,
    async () => {
      if (ids.length)
        await endParticipation(
          tx,
          and(
            inArray(messagingParticipants.conversationId, ids),
            inArray(
              messagingParticipants.actorEntityId,
              tx
                .select({ id: actors.entityId })
                .from(actors)
                .where(and(eq(actors.userId, userId), eq(actors.organizationId, organizationId))),
            ),
          ),
        );
    },
    {
      domain: "access",
      leaving: inArray(
        messagingParticipants.actorEntityId,
        people.map((person) => person.id),
      ),
    },
  );
  return null;
}
