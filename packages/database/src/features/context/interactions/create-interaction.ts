import type { InteractionKind } from "@substrate/contracts/context/interactions";

import {
  requireParticipants,
  writeParticipants,
  type ParticipantInput,
} from "../../../core/contacts/interactions/participants";
import { interactionTitle } from "../../../core/contacts/interactions/title";
import { workspaceContacts } from "../../../core/contacts/workspace";
import { recordCreatedFrom } from "../../../core/links/repository";
import type { RepositoryContext } from "../../../core/repository-context";
import { ValidationError } from "../../../errors";
import { applicationEvents } from "../../events";
import { recordSource, type ReadMessage } from "../source";

/** Where an interaction came from. Each origin keeps its own provenance. */
type InteractionSource =
  | { origin: "manual" }
  /** A summary of a message, which stays the interaction's source. */
  | { origin: "message_publication"; read: ReadMessage }
  /** A meeting: the interaction was created from the event, and the key names the occurrence. */
  | { origin: "calendar_event"; eventEntityId: string; sourceKey: string | null };

export type NewInteraction = {
  participants: ParticipantInput[];
  kind: InteractionKind;
  occurredAt: Date;
  endedAt: Date | null;
  summary: string;
  source: InteractionSource;
};

/**
 * The one writer of new interactions, for every origin. It checks each participant, records the
 * interaction with all of them, keeps its provenance, and records `interaction_created` in each
 * participant's history. Callers check origin-specific rules, such as message access.
 */
export async function createInteraction(ctx: RepositoryContext, input: NewInteraction) {
  const { contactInteractions } = workspaceContacts(ctx.scope.organizationId);
  const summary = input.summary.trim();
  if (!summary) throw new ValidationError("Write a summary.");
  if (input.endedAt && input.endedAt < input.occurredAt)
    throw new ValidationError("The end must not precede the start.");
  const contactIds = [...new Set(input.participants.map((entry) => entry.contactEntityId))];
  if (!contactIds.length) throw new ValidationError("Choose at least one contact.");
  const participants = contactIds.map((id) =>
    input.participants.find((entry) => entry.contactEntityId === id)!,
  );
  await requireParticipants(ctx, contactIds);
  const { source } = input;
  const entity = await ctx.createEntity("contact_interaction", {
    title: interactionTitle(summary),
  });
  const [interaction] = await ctx.db
    .insert(contactInteractions)
    .values({
      entityId: entity.entityId,
      organizationId: ctx.scope.organizationId,
      entityType: "contact_interaction",
      kind: input.kind,
      occurredAt: input.occurredAt,
      endedAt: input.endedAt,
      summary,
      origin: source.origin,
      sourceKey: source.origin === "calendar_event" ? source.sourceKey : null,
      createdByActorEntityId: ctx.scope.actorEntityId,
    })
    .returning();
  await writeParticipants(ctx, interaction!, participants);
  if (source.origin === "message_publication")
    await recordSource(
      ctx,
      { conversationId: source.read.conversation.id, messageId: source.read.message.id },
      {
        entityId: entity.entityId,
        entityType: "contact_interaction",
        accessEntityId: entity.entityId,
      },
      source.read,
    );
  if (source.origin === "calendar_event")
    await recordCreatedFrom(ctx, entity.entityId, source.eventEntityId);
  await applicationEvents.emit("interaction.created", {
    context: ctx,
    interactionId: entity.entityId,
    participants: contactIds,
  });
  return interaction!;
}
