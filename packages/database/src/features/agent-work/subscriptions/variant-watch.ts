import type { VariantCatalog } from "@substrate/contracts/objects/variants";
import { variantObjectKeys } from "@substrate/contracts/records";

import type { ObjectEvent, VariantChange } from "../../../core/objects/events";
import type { RepositoryContext } from "../../../core/repository-context";
import { ValidationError } from "../../../errors";
import { readVariantCatalog } from "../../objects/variants/catalog";
import { variantWatchId, type FieldWatch, type VariantWatch } from "./object-conditions";

export function variantWatch(fields: readonly FieldWatch[]) {
  return fields.find((field): field is VariantWatch => field.type === "variant");
}

export function compatibleVariant(
  watch: VariantWatch,
  catalog: VariantCatalog,
  revision: number,
  binding = false,
) {
  if (binding && watch.expectedRevision !== revision) return false;
  const variant = catalog.variants.find(
    (variant) => variant.id === watch.variantId && !variant.retired,
  );
  if (!variant) return false;
  if (!binding && watch.lifecycleId !== variant.lifecycleId) return false;
  const lifecycle = catalog.lifecycles.find((lifecycle) => lifecycle.id === variant.lifecycleId);
  if (variant.lifecycleId !== undefined && !lifecycle) return false;
  return [watch.fromStateId, watch.toStateId].every(
    (id) =>
      id === undefined || lifecycle?.states.some((state) => state.id === id && !state.retired),
  );
}

export async function validateVariantWatch(
  ctx: RepositoryContext,
  definitionId: string,
  watch: VariantWatch,
  binding = false,
) {
  const objectKey = variantObjectKeys.find(
    (key) => key === definitionId || (key === "table_row" && definitionId === watch.scopeId),
  );
  if (!objectKey) throw new ValidationError("The variant is outside the object definition.");
  const configured = await readVariantCatalog(ctx, { objectKey, scopeId: watch.scopeId });
  if (!configured || !compatibleVariant(watch, configured.catalog, configured.revision, binding))
    throw new ValidationError("Unknown, retired or stale variant watch.");
  return {
    revision: configured.revision,
    watch: {
      ...watch,
      lifecycleId: configured.catalog.variants.find((variant) => variant.id === watch.variantId)!
        .lifecycleId,
    },
  };
}

type VariantWatchInput = Pick<
  VariantWatch,
  "scopeId" | "variantId" | "expectedRevision" | "fromStateId" | "toStateId" | "changedTo"
>;

export function makeVariantWatch(input: VariantWatchInput): VariantWatch {
  return { ...input, id: variantWatchId, type: "variant" };
}

/** Selection versions alone are not lifecycle changes. Never look up the record's current state. */
export function matchesVariant(
  watch: VariantWatch,
  event: ObjectEvent,
  revision: number,
  requireTransition = true,
) {
  const change: VariantChange | undefined = event.variantChange;
  if (!change) return false;
  const sameScope = change.objectKey === event.entityType && change.scopeId === watch.scopeId;
  const sameRevision = change.revision === revision && change.after.revision === change.revision;
  if (!sameScope || !sameRevision || change.after.variantId !== watch.variantId) return false;
  if (watch.changedTo && change.before?.variantId === watch.variantId) return false;
  const unchanged =
    change.before?.variantId === change.after.variantId &&
    change.before.stateId === change.after.stateId;
  if (requireTransition && unchanged) return false;
  if (change.objectKey === "task" && event.accessEntityId !== change.scopeId) return false;
  if (change.objectKey === "table_row" && event.definitionId !== change.scopeId) return false;
  return (
    (watch.fromStateId === undefined ||
      (change.before?.variantId === watch.variantId &&
        change.before.stateId === watch.fromStateId)) &&
    (watch.toStateId === undefined || change.after.stateId === watch.toStateId)
  );
}
