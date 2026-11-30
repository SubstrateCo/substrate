import { interactionFields } from "@substrate/contracts/context/interactions";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { requireInteraction } from "../../../core/contacts/access";
import { archivedContactMessage, contactArchivedAt } from "../../../core/contacts/archive";
import { parseInput } from "../../../core/contacts/inputs";
import { contactInteractionRepository } from "../../../core/contacts/interactions/interactions.repository";
import type { RepositoryContext } from "../../../core/repository-context";
import { ValidationError } from "../../../errors";
import { recordCrmActivity } from "../../crm/activity/activity";
import { presentInteraction } from "../../crm/activity/actor-views";
import { z } from "zod";

const interactionUpdate = z.object({
  summary: z.string().trim().min(1).max(10000).optional(),
  kind: interactionFields.shape.kind.optional(),
  occurredAt: z.coerce.date().optional(),
  endedAt: z.coerce.date().nullable().optional(),
});
type ChangedField = "summary" | "kind" | "occurredAt" | "endedAt";
const time = (value: Date | null | undefined) => value?.getTime() ?? null;

export function contextInteractionActions(context: RepositoryContext) {
  return {
    /** Changes only the supplied fields. Kind and times change only on manual interactions. */
    updateInteraction(entityId: string, input: z.input<typeof interactionUpdate>) {
      const value = parseInput(interactionUpdate, input);
      // SAFETY: parsing strips unknown keys, so every own key is a field of interactionUpdate.
      const supplied = (Object.keys(value) as ChangedField[]).filter(
        (field) => value[field] !== undefined,
      );
      if (!supplied.length)
        throw new ValidationError("Supply summary, kind, occurredAt or endedAt to change.");
      return context.transaction(async (ctx) => {
        const checked = await requireInteraction(ctx, entityId);
        const { interaction: previous } = checked;
        if (await contactArchivedAt(ctx, previous.contactEntityId))
          throw new ValidationError(archivedContactMessage);
        const changed = supplied.filter((field) =>
          field === "summary" || field === "kind"
            ? value[field] !== previous[field]
            : time(value[field]) !== time(previous[field]),
        );
        if (!changed.length) return presentInteraction(ctx, previous);
        if (previous.origin !== "manual" && changed.some((field) => field !== "summary"))
          throw new ValidationError(
            "Only the summary of a meeting or published message can change. Leave kind, occurredAt and endedAt out.",
          );
        const occurredAt = value.occurredAt ?? previous.occurredAt;
        const endedAt = value.endedAt === undefined ? previous.endedAt : value.endedAt;
        if (endedAt && endedAt < occurredAt)
          throw new ValidationError("The end must not precede the start.");
        const repo = contactInteractionRepository(ctx);
        const interaction = await repo.update(
          entityId,
          Object.fromEntries(changed.map((field) => [field, value[field]])),
          checked,
        );
        await recordCrmActivity(ctx, {
          entityId: interaction.contactEntityId,
          action: "interaction_updated",
          changedFields: changed,
          relatedEntityId: entityId,
        });
        ctx.effects.hint({
          audience: realtimeKeys.entity(ctx.scope.organizationId, interaction.contactEntityId),
          domain: "context",
        });
        return presentInteraction(ctx, interaction);
      });
    },
    deleteInteraction(entityId: string) {
      return context.transaction(async (ctx) => {
        const repo = contactInteractionRepository(ctx);
        const previous = await repo.softDelete(entityId);
        await recordCrmActivity(ctx, {
          entityId: previous.contactEntityId,
          action: "interaction_deleted",
        });
        ctx.effects.hint({
          audience: realtimeKeys.entity(ctx.scope.organizationId, previous.contactEntityId),
          domain: "context",
        });
        return { entityId };
      });
    },
  };
}
