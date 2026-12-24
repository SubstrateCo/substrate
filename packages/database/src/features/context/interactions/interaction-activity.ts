import type { ActivityInput } from "@substrate/contracts/activity";
import { recordHint } from "@substrate/contracts/realtime";

import type { RepositoryContext } from "../../../core/repository-context";
import { recordActivity, recordActivities, type CheckedEntity } from "../../activity/activity";
import type { ApplicationEventBus } from "../../events";

const interactionEntity = (entityId: string): CheckedEntity => ({
  entityId,
  entityType: "contact_interaction",
  accessEntityId: entityId,
});

export function hintInteraction(ctx: RepositoryContext, interactionEntityId: string) {
  ctx.effects.hint(
    recordHint(
      ctx.scope.organizationId,
      { entityId: interactionEntityId, entityType: "contact_interaction" },
      ["detail", "activity", "related"],
    ),
  );
}

/**
 * Records an interaction event in each participant contact's history, and tells their viewers.
 * A deleted interaction is not named: nobody can open it. The caller has checked edit access on
 * the interaction and on new participants.
 */
async function recordParticipantActivity(
  ctx: RepositoryContext,
  interactionEntityId: string,
  contactEntityIds: string[],
  action: "interaction_created" | "interaction_updated" | "interaction_deleted",
  changes: Pick<ActivityInput, "changedFields"> = {},
) {
  const contacts = [...new Set(contactEntityIds)];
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
  await ctx.touchAll(contacts, []);
  for (const entityId of contacts)
    ctx.effects.hint(
      recordHint(ctx.scope.organizationId, { entityId, entityType: "contact" }, [
        "detail",
        "activity",
        "related",
      ]),
    );
}

/** Records a new interaction in its own history and in each participant's. */
async function recordInteractionCreated({
  context: ctx,
  interactionId: interactionEntityId,
  participants: contactEntityIds,
}: InteractionEvents["interaction.created"]) {
  hintInteraction(ctx, interactionEntityId);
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

type InteractionParticipants = {
  context: RepositoryContext;
  interactionId: string;
  participants: string[];
};
export type InteractionEvents = {
  "follow_up.created": { context: RepositoryContext; sourceId: string; taskId: string };
  "interaction.created": InteractionParticipants;
  "interaction.deleted": InteractionParticipants;
  "interaction.updated": {
    context: RepositoryContext;
    interactionId: string;
    before: { participants: string[] };
    after: { participants: string[] };
    changedFields: ("summary" | "kind" | "occurredAt" | "endedAt" | "participants")[];
  };
};

export function registerInteractionListeners(bus: ApplicationEventBus) {
  bus.on("interaction.created", recordInteractionCreated);
  bus.on("interaction.updated", recordInteractionUpdated);
  bus.on("interaction.deleted", recordInteractionDeleted);
  bus.on("follow_up.created", async ({ context, sourceId, taskId }) => {
    await recordActivity(context, {
      entityId: sourceId,
      action: "follow_up_created",
      relatedEntityId: taskId,
    });
  });
}

async function recordInteractionUpdated({
  context,
  interactionId,
  before,
  after,
  changedFields,
}: InteractionEvents["interaction.updated"]) {
  hintInteraction(context, interactionId);
  const old = new Set(before.participants);
  const current = new Set(after.participants);
  const added = after.participants.filter((id) => !old.has(id));
  const removed = before.participants.filter((id) => !current.has(id));
  await recordParticipantActivity(context, interactionId, added, "interaction_created");
  await recordParticipantActivity(context, interactionId, removed, "interaction_deleted");
  const fields = changedFields.filter((field) => field !== "participants");
  if (fields.length) {
    const kept = after.participants.filter((id) => old.has(id));
    await recordParticipantActivity(context, interactionId, kept, "interaction_updated", {
      changedFields: fields,
    });
  }
}

function recordInteractionDeleted({
  context,
  interactionId,
  participants,
}: InteractionParticipants) {
  hintInteraction(context, interactionId);
  return recordParticipantActivity(context, interactionId, participants, "interaction_deleted");
}
