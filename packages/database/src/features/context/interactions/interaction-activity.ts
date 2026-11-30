import type { ActivityInput } from "@substrate/contracts/activity";
import { recordHint } from "@substrate/contracts/realtime";

import type { RepositoryContext } from "../../../core/repository-context";
import { recordActivities, type CheckedEntity } from "../../activity/activity";

const interactionEntity = (entityId: string): CheckedEntity => ({
  entityId,
  entityType: "contact_interaction",
  accessEntityId: entityId,
});

/**
 * Records an interaction event in each participant contact's history, and tells their viewers.
 * A deleted interaction is not named: nobody can open it. The caller has checked edit access on
 * the interaction and on new participants.
 */
export async function recordParticipantActivity(
  ctx: RepositoryContext,
  interactionEntityId: string,
  contactEntityIds: string[],
  action: "interaction_created" | "interaction_updated" | "interaction_deleted",
  changes: Pick<ActivityInput, "changedFields"> = {},
) {
  const contacts = [...new Set(contactEntityIds)];
  ctx.effects.hint(
    recordHint(
      ctx.scope.organizationId,
      { entityId: interactionEntityId, entityType: "contact_interaction" },
      ["detail", "activity", "related"],
    ),
  );
  if (!contacts.length) return;
  const related = action === "interaction_deleted" ? {} : { relatedEntityId: interactionEntityId };
  await recordActivities(
    ctx,
    contacts.map((entityId) => ({ entityId, action, ...related, ...changes })),
    [
      ...contacts.map((entityId): CheckedEntity => ({ entityId, entityType: "contact" })),
      interactionEntity(interactionEntityId),
    ],
  );
  for (const entityId of contacts) {
    await ctx.touch(entityId);
    ctx.effects.hint(
      recordHint(ctx.scope.organizationId, { entityId, entityType: "contact" }, [
        "detail",
        "activity",
        "related",
      ]),
    );
  }
}

/** Records a new interaction in its own history and in each participant's. */
export async function recordInteractionCreated(
  ctx: RepositoryContext,
  interactionEntityId: string,
  contactEntityIds: string[],
) {
  await recordActivities(
    ctx,
    [{ entityId: interactionEntityId, action: "created" }],
    [interactionEntity(interactionEntityId)],
  );
  await recordParticipantActivity(
    ctx,
    interactionEntityId,
    contactEntityIds,
    "interaction_created",
  );
}
