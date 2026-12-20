import {
  interactionFields,
  interactionParticipants,
} from "@substrate/contracts/context/interactions";

import { requireInteraction } from "../../../core/contacts/access";
import { parseInput } from "../../../core/contacts/inputs";
import { contactInteractionRepository } from "../../../core/contacts/interactions/interactions.repository";
import {
  participantIds,
  requireParticipants,
  writeParticipants,
} from "../../../core/contacts/interactions/participants";
import { prepareObjectPatch } from "../../../core/objects";
import { objectChanges } from "../../../core/objects/events";
import type { RepositoryContext } from "../../../core/repository-context";
import { ValidationError } from "../../../errors";
import { recordActivity } from "../../activity/activity";
import { releaseDeletedRecords } from "../../resources/deleted-records";
import { recordParticipantActivity } from "./interaction-activity";
import { interactionObject } from "./objects";
import { presentInteraction } from "./present";
import { z } from "zod";

const interactionUpdate = z.object({
  participants: interactionParticipants.optional(),
  summary: z.string().trim().min(1).max(10000).optional(),
  kind: interactionFields.shape.kind.optional(),
  occurredAt: z.coerce.date().optional(),
  endedAt: z.coerce.date().nullable().optional(),
});
type ChangedField = "summary" | "kind" | "occurredAt" | "endedAt";
const fields: ChangedField[] = ["summary", "kind", "occurredAt", "endedAt"];
const sameSet = (left: string[], right: string[]) =>
  left.length === right.length && left.every((id) => right.includes(id));

function updateInteractionRecord(
  context: RepositoryContext,
  entityId: string,
  input: z.input<typeof interactionUpdate>,
) {
  const value = parseInput(interactionUpdate, input);
  const supplied = fields.filter((field) => value[field] !== undefined);
  if (!supplied.length && !value.participants)
    throw new ValidationError(
      "Supply participants, summary, kind, occurredAt or endedAt to change.",
    );
  return context.transaction(async (ctx) => {
    const checked = await requireInteraction(ctx, entityId);
    await ctx.claimRoot(checked.access);
    const { interaction: previous } = checked;
    // This native command checks origin rules below, after ignoring unchanged inputs.
    const plan = prepareObjectPatch(
      interactionObject(ctx.scope.organizationId, "manual"),
      Object.fromEntries(fields.map((field) => [field, previous[field]])),
      Object.fromEntries(supplied.map((field) => [field, value[field]])),
    );
    const changed = fields.filter((field) =>
      plan.changes.some((change) => change.fieldId === field),
    );
    const before = await participantIds(ctx, entityId);
    const moved = value.participants && !sameSet(value.participants, before);
    if (!changed.length && !moved) return previous;
    if (previous.origin !== "manual" && (moved || changed.some((field) => field !== "summary")))
      throw new ValidationError(
        "Only the summary of a meeting or published message can change. Leave participants, kind, occurredAt and endedAt out.",
      );
    const occurredAt = value.occurredAt ?? previous.occurredAt;
    const endedAt = value.endedAt === undefined ? previous.endedAt : value.endedAt;
    if (endedAt && endedAt < occurredAt)
      throw new ValidationError("The end must not precede the start.");
    const interaction = changed.length
      ? await contactInteractionRepository(ctx).update(
          entityId,
          Object.fromEntries(changed.map((field) => [field, plan.normalized[field]])),
          checked,
        )
      : previous;
    if (changed.includes("summary"))
      await recordActivity(
        ctx,
        {
          entityId,
          action: "updated",
          objectOnly: true,
          objectChanges: objectChanges(
            interactionObject(ctx.scope.organizationId, previous.origin),
            { summary: previous.summary },
            { summary: interaction.summary },
          ),
        },
        checked.access,
      );
    let after = before;
    if (moved && value.participants) {
      await requireParticipants(
        ctx,
        value.participants.filter((id) => !before.includes(id)),
      );
      await writeParticipants(
        ctx,
        interaction,
        value.participants.map((contactEntityId) => ({ contactEntityId })),
        { replace: true },
      );
      after = value.participants;
    }
    const added = after.filter((id) => !before.includes(id));
    const removed = before.filter((id) => !after.includes(id));
    const kept = after.filter((id) => before.includes(id));
    await recordParticipantActivity(ctx, entityId, added, "interaction_created");
    await recordParticipantActivity(ctx, entityId, removed, "interaction_deleted");
    if (changed.length)
      await recordParticipantActivity(ctx, entityId, kept, "interaction_updated", {
        changedFields: changed,
      });
    return interaction;
  });
}

export function contextInteractionActions(context: RepositoryContext) {
  return {
    update(
      ...[entityId, input]: Parameters<ReturnType<typeof contactInteractionRepository>["update"]>
    ) {
      return updateInteractionRecord(context, entityId, input);
    },
    /**
     * Changes only the supplied fields. Participants, kind and times change only on manual
     * interactions. `participants` replaces the whole list.
     */
    updateInteraction(entityId: string, input: z.input<typeof interactionUpdate>) {
      return context.transaction(async (ctx) =>
        presentInteraction(ctx, await updateInteractionRecord(ctx, entityId, input)),
      );
    },
    deleteInteraction(entityId: string) {
      return context.transaction(async (ctx) => {
        const previous = await contactInteractionRepository(ctx).softDelete(entityId);
        await releaseDeletedRecords(ctx, [entityId]);
        await recordParticipantActivity(
          ctx,
          entityId,
          previous.participants,
          "interaction_deleted",
        );
        return { entityId };
      });
    },
  };
}
