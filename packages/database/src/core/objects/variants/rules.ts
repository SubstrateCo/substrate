import {
  variantCatalog,
  variantWrite,
  type VariantCatalog,
  type VariantSelection,
  type VariantWrite,
} from "@substrate/contracts/objects/variants";

import { ConflictError, ValidationError } from "../../../errors";
import type { ObjectDefinition, ObjectRecord } from "../api";

function unique(ids: readonly string[], label: string) {
  if (new Set(ids).size !== ids.length) throw new ValidationError(`Duplicate ${label}.`);
}

export function validateVariantCatalog(
  catalog: VariantCatalog,
  definition: ObjectDefinition,
  categories: readonly string[],
): void {
  const parsed = variantCatalog.safeParse(catalog);
  if (!parsed.success) throw new ValidationError(parsed.error.message);
  unique(
    catalog.variants.map((variant) => variant.id),
    "variant ID",
  );
  unique(
    catalog.lifecycles.map((item) => item.id),
    "lifecycle ID",
  );
  const field = (id: string) => {
    if (!Object.hasOwn(definition.fields, id)) throw new ValidationError(`Unknown field ${id}.`);
    return definition.fields[id]!;
  };
  const requiredFields = (ids: readonly string[] = []) => {
    unique(ids, "required field");
    for (const id of ids) field(id);
  };
  if (catalog.defaultVariantId !== undefined) {
    const variant = catalog.variants.find((item) => item.id === catalog.defaultVariantId);
    if (!variant || variant.retired)
      throw new ValidationError("The default variant must exist and be active.");
  }
  for (const lifecycle of catalog.lifecycles) {
    unique(
      lifecycle.states.map((state) => state.id),
      "state ID",
    );
    const states = new Set(lifecycle.states.map((state) => state.id));
    if (!states.has(lifecycle.initialStateId))
      throw new ValidationError("The initial state must belong to its lifecycle.");
    if (lifecycle.states.find((state) => state.id === lifecycle.initialStateId)?.retired)
      throw new ValidationError("The initial state cannot be retired.");
    for (const state of lifecycle.states) {
      if (!categories.includes(state.category))
        throw new ValidationError(`Unknown category ${state.category}.`);
      requiredFields(state.requiredFieldIds);
    }
    unique(
      (lifecycle.transitions ?? []).map((transition) => `${transition.from}:${transition.to}`),
      "transition",
    );
    for (const transition of lifecycle.transitions ?? []) {
      if (!states.has(transition.from) || !states.has(transition.to))
        throw new ValidationError("Transition states must belong to their lifecycle.");
      if (lifecycle.states.find((state) => state.id === transition.from)?.terminal)
        throw new ValidationError("Terminal states cannot have outgoing transitions.");
      requiredFields(transition.requiredFieldIds);
    }
  }
  const mentioned = new Set(
    catalog.variants.flatMap((variant) => variant.fields.map((item) => item.fieldId)),
  );
  for (const variant of catalog.variants) {
    unique(
      variant.fields.map((item) => item.fieldId),
      "variant field",
    );
    for (const item of variant.fields) {
      const definitionField = field(item.fieldId);
      if (item.defaultValue !== undefined) {
        const identityOrMultiple =
          definitionField.reference !== undefined ||
          definitionField.cardinality === "many" ||
          ["actor", "record", "reference", "multi_select"].includes(definitionField.type);
        if (
          identityOrMultiple ||
          definitionField.protected ||
          !definitionField.operations.includes("write")
        )
          throw new ValidationError(`Field ${item.fieldId} cannot have a default.`);
        try {
          definitionField.codec.parse(item.defaultValue);
        } catch {
          throw new ValidationError(`Invalid default for field ${item.fieldId}.`);
        }
      }
    }
    if (variant.lifecycleId !== undefined) {
      const lifecycle = catalog.lifecycles.find((item) => item.id === variant.lifecycleId);
      if (!lifecycle) throw new ValidationError("Unknown variant lifecycle.");
      const applicable = new Set(variant.fields.map((item) => item.fieldId));
      for (const id of [
        ...lifecycle.states.flatMap((state) => state.requiredFieldIds ?? []),
        ...(lifecycle.transitions ?? []).flatMap((transition) => transition.requiredFieldIds ?? []),
      ]) {
        if (mentioned.has(id) && !applicable.has(id))
          throw new ValidationError(`Required field ${id} does not apply to this variant.`);
      }
    }
  }
}

export function availableStateIds(catalog: VariantCatalog, current?: VariantSelection): string[] {
  if (!current) return [];
  const variant = catalog.variants.find((item) => item.id === current.variantId);
  const lifecycle = catalog.lifecycles.find((item) => item.id === variant?.lifecycleId);
  const assigned = lifecycle?.states.find((state) => state.id === current.stateId);
  if (!lifecycle || !assigned) return [];
  return lifecycle.states
    .filter((state) => {
      if (state.id === current.stateId) return true;
      if (assigned.terminal || state.retired) return false;
      return (
        lifecycle.transitions === undefined ||
        lifecycle.transitions.some(
          (transition) => transition.from === current.stateId && transition.to === state.id,
        )
      );
    })
    .map((state) => state.id);
}

interface VariantPlan {
  selection?: VariantSelection;
  defaults: Record<string, string | number | boolean>;
  category?: string;
}

export function planVariant(input: {
  catalog: VariantCatalog;
  revision: number;
  current?: VariantSelection;
  write?: VariantWrite;
  values: ObjectRecord;
  changedFieldIds: readonly string[];
  creating: boolean;
  allowUnrestrictedInitialState?: boolean;
}): VariantPlan {
  const { catalog, revision, current, write, values, changedFieldIds, creating } = input;
  if (write) {
    const parsed = variantWrite.safeParse(write);
    if (!parsed.success) throw new ValidationError(parsed.error.message);
    if (write.expectedRevision !== revision || write.expectedVersion !== (current?.version ?? 0))
      throw new ConflictError("Variant metadata changed. Reload before writing.");
  }
  const variantId =
    write?.variantId ?? current?.variantId ?? (creating ? catalog.defaultVariantId : undefined);
  const variant = catalog.variants.find((item) => item.id === variantId);
  if (variantId !== undefined && !variant) throw new ValidationError("Unknown variant.");
  const retyping = variantId !== current?.variantId;
  const currentVariant = catalog.variants.find((item) => item.id === current?.variantId);
  if (retyping && currentVariant?.lifecycleId !== undefined)
    throw new ValidationError(
      "Changing a lifecycle-backed variant requires a safe conversion policy.",
    );
  if (variant?.retired && (creating || retyping))
    throw new ValidationError("A retired variant cannot be selected.");
  const applicable = new Set(variant?.fields.map((field) => field.fieldId) ?? []);
  const mentioned = new Set(
    catalog.variants.flatMap((item) => item.fields.map((field) => field.fieldId)),
  );
  for (const id of changedFieldIds) {
    if (mentioned.has(id) && !applicable.has(id))
      throw new ValidationError(`Field ${id} does not apply to the selected variant.`);
  }
  const defaults = Object.fromEntries(
    (creating ? (variant?.fields ?? []) : []).flatMap((field) => {
      const missing = !Object.hasOwn(values, field.fieldId) || values[field.fieldId] === undefined;
      return field.defaultValue !== undefined && missing
        ? [[field.fieldId, field.defaultValue] as const]
        : [];
    }),
  );
  const lifecycle = catalog.lifecycles.find((item) => item.id === variant?.lifecycleId);
  if (variant?.lifecycleId !== undefined && !lifecycle)
    throw new ValidationError("Unknown variant lifecycle.");
  const stateId =
    write?.stateId ?? (creating || retyping ? lifecycle?.initialStateId : current?.stateId);
  if (!lifecycle && stateId !== undefined)
    throw new ValidationError("This variant has no lifecycle.");
  const state = lifecycle?.states.find((item) => item.id === stateId);
  if (lifecycle && !state) throw new ValidationError("Unknown lifecycle state.");
  if (
    (creating || retyping) &&
    stateId !== lifecycle?.initialStateId &&
    !(input.allowUnrestrictedInitialState && creating && lifecycle?.transitions === undefined)
  )
    throw new ValidationError("A new selection must start in the initial state.");
  const moving = !creating && !retyping && stateId !== current?.stateId;
  const entering = creating || retyping || moving;
  if (state?.retired && entering)
    throw new ValidationError("A retired lifecycle state cannot be selected.");
  const assigned = lifecycle?.states.find((item) => item.id === current?.stateId);
  if (moving && assigned?.terminal)
    throw new ValidationError("A terminal lifecycle state cannot be left.");
  const transition = moving
    ? lifecycle?.transitions?.find((item) => item.from === current?.stateId && item.to === stateId)
    : undefined;
  if (moving && lifecycle?.transitions !== undefined && !transition)
    throw new ValidationError("This lifecycle transition is not allowed.");
  const required = [
    ...(variant?.fields.filter((field) => field.required).map((field) => field.fieldId) ?? []),
    ...(state?.requiredFieldIds ?? []),
    ...(transition?.requiredFieldIds ?? []),
  ];
  for (const id of required) {
    const supplied = Object.hasOwn(values, id) ? values[id] : undefined;
    const value = supplied === undefined && Object.hasOwn(defaults, id) ? defaults[id] : supplied;
    const emptyCollection = Array.isArray(value) && !value.length;
    // eslint-disable-next-line deslop/no-runtime-typeof -- Field codecs already validate values; only text has whitespace emptiness.
    const emptyText = typeof value === "string" && value.trim() === "";
    const missing = value === undefined || value === null;
    if (missing || emptyText || emptyCollection)
      throw new ValidationError(`Field ${id} is required.`);
  }
  const result: VariantPlan = { defaults };
  if (!variant) return result;
  const changed = creating || retyping || moving || changedFieldIds.length > 0;
  if (changed) {
    result.selection = { variantId: variant.id, revision, version: (current?.version ?? 0) + 1 };
    if (stateId !== undefined) result.selection.stateId = stateId;
  } else {
    result.selection = current;
  }
  if (state) result.category = state.category;
  return result;
}
