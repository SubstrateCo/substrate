import { ValidationError } from "../../errors";
import type {
  FieldCodec,
  ObjectChange,
  ObjectDefinition,
  ObjectFields,
  ObjectRecord,
  ObjectWritableValues,
} from "./api";
import { objectField } from "./definition";
import { isDeepStrictEqual } from "node:util";

export const equalCellValues: FieldCodec["equals"] = (before, after) =>
  before === after || (Array.isArray(before) && isDeepStrictEqual(before, after));

export function normalizeObjectPatch<Fields extends ObjectFields>(
  definition: ObjectDefinition<Fields>,
  patch: Readonly<ObjectRecord>,
): Partial<ObjectWritableValues<Fields>> {
  const result: ObjectRecord = {};
  for (const [id, value] of Object.entries(patch)) {
    const field = objectField(definition, id, "write");
    if (field.protected) throw new ValidationError(`Field ${id} requires its native command.`);
    // An omitted value is not a clear. Null is accepted only by a nullable codec.
    if (value !== undefined)
      Object.defineProperty(result, id, {
        value: field.codec.parse(value),
        enumerable: true,
        configurable: true,
        writable: true,
      });
  }
  // SAFETY: Each own key was resolved against Fields and parsed by that field's codec.
  return result as Partial<ObjectWritableValues<Fields>>;
}

export function detectObjectChanges(
  definition: ObjectDefinition,
  before: Readonly<ObjectRecord>,
  after: Readonly<ObjectRecord>,
): ObjectChange[] {
  const changes: ObjectChange[] = [];
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const field = objectField(definition, id, "read");
    const previous = Object.hasOwn(before, id) ? before[id] : undefined;
    const next = Object.hasOwn(after, id) ? after[id] : undefined;
    if (previous === undefined && next === undefined) continue;
    if (previous !== undefined && next !== undefined && field.codec.equals(previous, next))
      continue;
    changes.push({
      fieldId: id,
      partition: field.binding.partition,
      before: previous,
      after: next,
    });
  }
  return changes;
}

function partitionObjectChanges(changes: readonly ObjectChange[]) {
  const partitions = new Map<string, ObjectRecord>();
  for (const change of changes) {
    let values = partitions.get(change.partition);
    if (!values) {
      const empty: ObjectRecord = Object.create(null);
      values = empty;
      partitions.set(change.partition, values);
    }
    values[change.fieldId] = change.after;
  }
  return partitions;
}

/** Normalize once, compare the supplied fields only, and retain untouched sparse extensions. */
export function prepareObjectPatch<Fields extends ObjectFields>(
  definition: ObjectDefinition<Fields>,
  before: Readonly<ObjectRecord>,
  patch: Readonly<ObjectRecord>,
  clearFieldIds: readonly (keyof Fields & string)[] = [],
) {
  const normalized = normalizeObjectPatch(definition, patch);
  const after = { ...before, ...normalized };
  for (const id of clearFieldIds) {
    const field = objectField(definition, id, "write");
    if (field.protected) throw new ValidationError(`Field ${id} requires its native command.`);
    if (Object.hasOwn(normalized, id))
      throw new ValidationError(`Field ${id} cannot be set and cleared together.`);
    delete after[id];
  }
  const changes = detectObjectChanges(definition, before, after);
  return { normalized, after, changes, partitions: partitionObjectChanges(changes) };
}
