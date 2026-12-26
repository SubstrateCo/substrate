import { activityFields } from "@substrate/contracts/activity";

import type { DatabaseExecutor } from "../../../../core/executor";
import { changedObjectEventFields, type ObjectActivity } from "../../../../core/objects/events";
import { pairKey, readablePairs } from "../../../../core/permissions/readable-pairs";
import { RepositoryContext } from "../../../../core/repository-context";
import { AccessDeniedError, AppDisabledError, ValidationError } from "../../../../errors";
import { objectCandidate } from "../../../objects/events/normalize";
import { filterCurrentValues } from "../current-values";
import { disableObjectBinding } from "../object-bindings";
import { agentObjectBindings } from "../object-bindings.schema";
import { compatibleBinding, matchesDefinedChange, objectDefinition } from "../object-definitions";
import type { SubscriptionRow } from "../subscriptions";
import { matchesVariant, validateVariantWatch, variantWatch } from "../variant-watch";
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
  const variant = variantWatch(binding.fields);
  const current = binding.conditions.filter((condition) => condition.operator === "current_equals");
  const historical = binding.conditions.filter(
    (condition) => condition.operator !== "current_equals",
  );
  const fields = binding.fields.filter(
    (field) =>
      field.type !== "variant" &&
      (!current.some((condition) => condition.fieldId === field.id) ||
        historical.some((condition) => condition.fieldId === field.id)),
  );
  let variantRevision = 0;
  const reader = RepositoryContext.forRead(db, {
    organizationId: binding.organizationId,
    actorEntityId: subscription.agentActorEntityId,
  });
  try {
    if (variant)
      variantRevision = (await validateVariantWatch(reader, binding.definitionId, variant))
        .revision;
    definition = await objectDefinition(reader, binding.definitionId);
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
    let candidate = objectCandidate(event);
    if (!candidate) return [];
    if (!variant && candidate.historical.group !== "content") return [];
    if (
      variant &&
      !matchesVariant(
        variant,
        candidate,
        variantRevision,
        fields.length === 0 || variant.fromStateId !== undefined || variant.toStateId !== undefined,
      )
    )
      return [];
    if (variant && event.variantChange?.patch) {
      const { before, after } = event.variantChange.patch;
      candidate = {
        ...candidate,
        before: { ...candidate.before, ...before },
        after: { ...candidate.after, ...after },
        changedFieldIds: [
          ...new Set([...candidate.changedFieldIds, ...changedObjectEventFields(before, after)]),
        ],
      };
    }
    const sameDefinition =
      candidate.definitionId === binding.definitionId &&
      candidate.schemaRevision === definition.revision;
    const inScope =
      subscriptionCovers(subscription, candidate) || subscriptionCovers(subscription, event);
    const alreadyWoken =
      wakes.has(`${subscription.userAgentId}:${candidate.activityId}`) ||
      wakes.has(`${subscription.userAgentId}:record:${candidate.entityId}`);
    if (!sameDefinition || !inScope || alreadyWoken) return [];
    const filteredFields = variant
      ? [
          ...new Set([
            ...candidate.historical.changedFields,
            ...activityFields.filter((field) => candidate.changedFieldIds.includes(field)),
          ]),
        ]
      : candidate.historical.changedFields;
    if (!groupMatches(subscription.filter, "content", filteredFields)) return [];
    if (
      fields.length > 0 &&
      (historical.length
        ? !matchesDefinedChange(definition, fields, historical, candidate.before, candidate.after)
        : !fields.some((field) => candidate.changedFieldIds.includes(field.id)))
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
  const visible = hits.filter(({ entityId }) => readable.has(pairKey({ actorEntityId, entityId })));
  const matching = current.length
    ? await filterCurrentValues(reader, binding.definitionId, current, visible)
    : undefined;
  return visible.flatMap(({ activityId, entityId, entityType }) =>
    matching && !matching.has(entityId) ? [] : [{ activityId, entityId, entityType }],
  );
}
