import type { DatabaseExecutor } from "../../../../core/executor";
import type { ObjectActivity } from "../../../../core/objects/events";
import { pairKey, readablePairs } from "../../../../core/permissions/readable-pairs";
import { RepositoryContext } from "../../../../core/repository-context";
import { AccessDeniedError, AppDisabledError, ValidationError } from "../../../../errors";
import { objectCandidate } from "../../../objects/events/normalize";
import { disableObjectBinding } from "../object-bindings";
import { agentObjectBindings } from "../object-bindings.schema";
import { compatibleBinding, matchesDefinedChange, objectDefinition } from "../object-definitions";
import type { SubscriptionRow } from "../subscriptions";
import { groupMatches, subscriptionCovers } from "./match";

/** A present but invalid binding matches nothing. It never becomes a broad subscription. */
export async function boundObjectEvents(
  db: DatabaseExecutor,
  subscription: SubscriptionRow,
  binding: typeof agentObjectBindings.$inferSelect,
  events: ObjectActivity[],
  wakes: ReadonlySet<string>,
) {
  if (binding.disabledReason) return [];
  if (
    binding.subscriptionRevision !== subscription.revision ||
    subscription.createdBy !== "owner" ||
    subscription.status !== "active"
  ) {
    await disableObjectBinding(db, binding, "subscription_authorization_changed");
    return [];
  }
  let definition;
  try {
    definition = await objectDefinition(
      RepositoryContext.forRead(db, {
        organizationId: binding.organizationId,
        actorEntityId: subscription.agentActorEntityId,
      }),
      binding.definitionId,
    );
  } catch (error) {
    if (error instanceof AccessDeniedError || error instanceof AppDisabledError) {
      await disableObjectBinding(db, binding, "owner_access_lost");
      return [];
    }
    if (error instanceof ValidationError) {
      await disableObjectBinding(db, binding, "incompatible_definition");
      return [];
    }
    throw error;
  }
  if (!definition || !compatibleBinding(binding.fields, binding.conditions, definition)) {
    await disableObjectBinding(db, binding, "incompatible_definition");
    return [];
  }
  const hits = events.flatMap((event) => {
    if (!event.createdAt || event.createdAt < binding.activatedAt) return [];
    const candidate = objectCandidate(event);
    if (!candidate) return [];
    const sameDefinition =
      candidate.definitionId === binding.definitionId &&
      candidate.schemaRevision === definition.revision;
    const inScope =
      subscriptionCovers(subscription, candidate) || subscriptionCovers(subscription, event);
    const alreadyWoken =
      wakes.has(`${subscription.userAgentId}:${candidate.activityId}`) ||
      wakes.has(`${subscription.userAgentId}:record:${candidate.entityId}`);
    if (!sameDefinition || !inScope || alreadyWoken) return [];
    if (!groupMatches(subscription, "content", candidate.historical.changedFields)) return [];
    if (
      binding.conditions.length
        ? !matchesDefinedChange(
            definition,
            binding.fields,
            binding.conditions,
            candidate.before,
            candidate.after,
          )
        : !binding.fields.some((field) => candidate.changedFieldIds.includes(field.id))
    )
      return [];
    return [candidate];
  });
  if (!hits.length) return [];
  const actorEntityId = subscription.agentActorEntityId;
  const ids = [
    ...new Set(
      hits.flatMap((event) => [
        event.entityId,
        ...(binding.definitionEntityId ? [binding.definitionEntityId] : []),
      ]),
    ),
  ];
  const readable = await readablePairs(
    db,
    binding.organizationId,
    ids.map((entityId) => ({ actorEntityId, entityId })),
  );
  if (
    subscription.scope !== "type" &&
    ids.some((entityId) => !readable.has(pairKey({ actorEntityId, entityId })))
  ) {
    await disableObjectBinding(db, binding, "owner_access_lost");
    return [];
  }
  return hits.flatMap((event) =>
    readable.has(pairKey({ actorEntityId, entityId: event.entityId }))
      ? [
          {
            activityId: event.activityId,
            entityId: event.entityId,
            entityType: event.entityType,
          },
        ]
      : [],
  );
}
