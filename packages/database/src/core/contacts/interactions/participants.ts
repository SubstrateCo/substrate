import type { InteractionParticipantRole } from "@substrate/contracts/context/interactions";

import { requireUnarchived } from "../../entities/archive";
import { headerOn } from "../../entities/header";
import type { RepositoryContext } from "../../repository-context";
import { contactHeader } from "../record";
import { workspaceContacts } from "../workspace";
import { and, asc, eq, inArray, notInArray } from "drizzle-orm";

export type ParticipantInput = { contactEntityId: string; role?: InteractionParticipantRole };
export type InteractionParticipant = {
  contactEntityId: string;
  name: string;
  role: InteractionParticipantRole;
};

/** New participants must be live, unarchived contacts the actor can edit. */
export async function requireParticipants(ctx: RepositoryContext, contactEntityIds: string[]) {
  const ids = [...new Set(contactEntityIds)];
  if (!ids.length) return;
  const contacts = await ctx.requireAccessAll(ids, "edit", { type: "contact" });
  for (const contact of contacts) requireUnarchived(contact.entity, "Restore the contact first.");
}

/**
 * Adds participants the interaction does not have yet, at its occurrence time, and returns the
 * contacts it added. With `replace`, it also removes the participants the list leaves out.
 */
export async function writeParticipants(
  ctx: RepositoryContext,
  interaction: { entityId: string; occurredAt: Date },
  participants: ParticipantInput[],
  { replace = false }: { replace?: boolean } = {},
) {
  const { organizationId } = ctx.scope;
  const { interactionParticipants } = workspaceContacts(organizationId);
  const target = and(
    eq(interactionParticipants.organizationId, organizationId),
    eq(interactionParticipants.interactionEntityId, interaction.entityId),
  );
  const ids = participants.map((participant) => participant.contactEntityId);
  if (replace)
    await ctx.db
      .delete(interactionParticipants)
      .where(
        and(
          target,
          ids.length ? notInArray(interactionParticipants.contactEntityId, ids) : undefined,
        ),
      );
  if (!participants.length) return [];
  const added = await ctx.db
    .insert(interactionParticipants)
    .values(
      participants.map((participant) => ({
        organizationId,
        interactionEntityId: interaction.entityId,
        contactEntityId: participant.contactEntityId,
        role: participant.role ?? "participant",
        occurredAt: interaction.occurredAt,
      })),
    )
    .onConflictDoNothing()
    .returning({ contactEntityId: interactionParticipants.contactEntityId });
  return added.map((row) => row.contactEntityId);
}

/** Keeps the participants' copy of the occurrence time equal to the interaction's. */
export async function moveParticipants(ctx: RepositoryContext, entityId: string, occurredAt: Date) {
  const { interactionParticipants } = workspaceContacts(ctx.scope.organizationId);
  await ctx.db
    .update(interactionParticipants)
    .set({ occurredAt })
    .where(
      and(
        eq(interactionParticipants.organizationId, ctx.scope.organizationId),
        eq(interactionParticipants.interactionEntityId, entityId),
      ),
    );
}

export async function participantIds(ctx: RepositoryContext, entityId: string) {
  const { interactionParticipants } = workspaceContacts(ctx.scope.organizationId);
  const rows = await ctx.db
    .select({ contactEntityId: interactionParticipants.contactEntityId })
    .from(interactionParticipants)
    .where(
      and(
        eq(interactionParticipants.organizationId, ctx.scope.organizationId),
        eq(interactionParticipants.interactionEntityId, entityId),
      ),
    );
  return rows.map((row) => row.contactEntityId);
}

/** The named participants of each interaction, by interaction ID, ordered by name. */
export async function participantsOf(ctx: RepositoryContext, interactionEntityIds: string[]) {
  const byInteraction = new Map<string, InteractionParticipant[]>();
  const ids = [...new Set(interactionEntityIds)];
  if (!ids.length) return byInteraction;
  const { interactionParticipants } = workspaceContacts(ctx.scope.organizationId);
  const rows = await ctx.db
    .select({
      interactionEntityId: interactionParticipants.interactionEntityId,
      contactEntityId: interactionParticipants.contactEntityId,
      name: contactHeader.title,
      role: interactionParticipants.role,
    })
    .from(interactionParticipants)
    .innerJoin(
      contactHeader,
      headerOn(contactHeader, {
        organizationId: interactionParticipants.organizationId,
        entityId: interactionParticipants.contactEntityId,
      }),
    )
    .where(
      and(
        eq(interactionParticipants.organizationId, ctx.scope.organizationId),
        inArray(interactionParticipants.interactionEntityId, ids),
        ctx.readable(interactionParticipants.contactEntityId, "view", "contact"),
      ),
    )
    .orderBy(asc(contactHeader.title), asc(interactionParticipants.contactEntityId));
  for (const { interactionEntityId, ...participant } of rows) {
    const list = byInteraction.get(interactionEntityId) ?? [];
    list.push(participant);
    byInteraction.set(interactionEntityId, list);
  }
  return byInteraction;
}
