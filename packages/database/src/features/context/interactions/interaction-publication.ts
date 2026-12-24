import { interactionFields } from "@substrate/contracts/context/interactions";

import { parseInput } from "../../../core/contacts/inputs";
import { contactInteractionRepository } from "../../../core/contacts/interactions/interactions.repository";
import { workspaceContacts } from "../../../core/contacts/workspace";
import type { RepositoryContext } from "../../../core/repository-context";
import { recordRequest, requestFingerprint } from "../../../core/requests/once";
import { idempotentRequests } from "../../../core/requests/schema";
import { AccessDeniedError } from "../../../errors";
import { requireMessage } from "../../messaging/access";
import { messageEntityReferences } from "../schema";
import { createInteraction } from "./create-interaction";
import { presentInteraction } from "./present";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

const publicationInput = interactionFields.extend({
  messageId: z.uuid(),
  consentToContactAudience: z.literal(true),
});

/**
 * Publishes an approved summary of a message as one interaction with its participants. A message
 * makes at most one interaction: a retry returns it as it is now.
 */
export async function publishInteraction(
  context: RepositoryContext,
  input: z.input<typeof publicationInput>,
) {
  const value = parseInput(publicationInput, input);
  const { scope } = context;
  const { contactInteractions } = workspaceContacts(scope.organizationId);
  if (!scope.userId) throw new AccessDeniedError();
  const identity = { userId: scope.userId, organizationId: scope.organizationId };
  return context.transaction(async (ctx) => {
    const read = await requireMessage(ctx.db, identity, value.messageId);
    if (read.conversation.organizationId !== scope.organizationId || read.message.deletedAt)
      throw new AccessDeniedError();
    // Publication belongs to the message, not the caller. The ledger's partial unique key
    // makes competing actors wait for the same publication before looking up its source.
    await ctx.db
      .insert(idempotentRequests)
      .values({
        organizationId: scope.organizationId,
        actorEntityId: scope.actorEntityId,
        operation: "publish_contact_interaction",
        requestId: value.messageId,
        fingerprint: requestFingerprint({ messageId: value.messageId }),
      })
      .onConflictDoNothing();
    const [existing] = await ctx.db
      .select({ entityId: contactInteractions.entityId })
      .from(contactInteractions)
      .innerJoin(
        messageEntityReferences,
        and(
          eq(messageEntityReferences.organizationId, contactInteractions.organizationId),
          eq(messageEntityReferences.entityId, contactInteractions.entityId),
          eq(messageEntityReferences.messageId, value.messageId),
          eq(messageEntityReferences.purpose, "source"),
        ),
      )
      .where(eq(contactInteractions.organizationId, scope.organizationId));
    if (existing)
      return presentInteraction(
        ctx,
        await contactInteractionRepository(ctx).get(existing.entityId),
      );
    const interaction = await createInteraction(ctx, {
      participants: value.participants.map((contactEntityId) => ({ contactEntityId })),
      kind: value.kind,
      occurredAt: new Date(value.occurredAt),
      endedAt: value.endedAt ? new Date(value.endedAt) : null,
      summary: value.summary,
      source: { origin: "message_publication", read },
    });
    await recordRequest(ctx, "publish_contact_interaction", value.messageId, interaction.entityId);
    return presentInteraction(ctx, interaction);
  });
}
