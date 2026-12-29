import {
  activityEventGroup,
  eventChangedFields,
  type ActivityAction,
  type ActivityField,
  type EventGroup,
} from "@substrate/contracts/activity";
import type { VariantSelection } from "@substrate/contracts/objects/variants";
import type { EntityType, VariantObjectKey } from "@substrate/contracts/records";

import { ValidationError } from "../../errors";
import type { ObjectChange as FieldChange, ObjectDefinition, ObjectRecord } from "./api";
import { equalCellValues } from "./changes";
import { sql, type SQLWrapper } from "drizzle-orm";
import { z } from "zod";

const objectScalar = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export const objectChange = z.strictObject({
  fieldId: z.string(),
  before: objectScalar,
  after: objectScalar,
});
export type ObjectChange = Omit<FieldChange<z.infer<typeof objectScalar>>, "partition">;

export type VariantChange = {
  objectKey: VariantObjectKey;
  scopeId: string;
  revision: number;
  before?: VariantSelection;
  after: VariantSelection;
  patch?: { before: ObjectEventValues; after: ObjectEventValues };
};

export function nativeScalarField(definition: ObjectDefinition, fieldId: string) {
  const field = definition.fields[fieldId];
  return !!(
    definition.identity.kind === "builtin" &&
    field &&
    field.binding.events === "scalar" &&
    !field.reference &&
    field.cardinality === "one" &&
    ["text", "url", "number", "checkbox", "date", "datetime", "select"].includes(field.type) &&
    field.operations.includes("read")
  );
}

/** Build sparse, codec-checked patches from values already read by the native writer. */
export function objectChanges(
  definition: ObjectDefinition,
  before: Readonly<ObjectRecord>,
  after: Readonly<ObjectRecord>,
): ObjectChange[] {
  return Object.keys(after).flatMap((fieldId) => {
    if (!nativeScalarField(definition, fieldId))
      throw new ValidationError("This native field does not record scalar patches.");
    const field = definition.fields[fieldId]!;
    const oldValue = objectScalar.parse(
      before[fieldId] === null ? null : field.codec.parse(before[fieldId]),
    );
    const newValue = objectScalar.parse(
      after[fieldId] === null ? null : field.codec.parse(after[fieldId]),
    );
    return field.codec.equals(oldValue, newValue)
      ? []
      : [{ fieldId, before: oldValue, after: newValue }];
  });
}

/** The subject and scope of a committed object change, independent of its consumers. */
export type ObjectEventTarget = {
  entityId: string;
  entityType: EntityType;
  accessEntityId: string | null;
  responsibleActorEntityId: string | null;
};

export type ObjectActivity = ObjectEventTarget & {
  id: string;
  createdAt?: Date;
  action: ActivityAction;
  changedFields: ActivityField[];
  relatedEntityId?: string | null;
  changes?: { before: unknown; after: unknown } | null;
  schemaRevision?: number | null;
  /** Private, transaction-local patches. Never persist or expose these with the audit. */
  objectChanges?: ObjectChange[];
  variantChange?: VariantChange;
  /** New native audit coverage must not broaden ordinary subscription matching. */
  objectOnly?: boolean;
};

export const objectEventValue = z.union([objectScalar, z.array(z.uuid())]);
export const objectEventValues = z.record(z.string(), objectEventValue);
export type ObjectEventValues = z.infer<typeof objectEventValues>;
export const objectEventAudit = z.object({
  before: objectEventValues.nullable(),
  after: objectEventValues.nullable(),
});

export type ObjectEvent = ObjectEventTarget & {
  activityId: string;
  definitionId: string;
  schemaRevision: number;
  changedFieldIds: string[];
  before: ObjectEventValues;
  after: ObjectEventValues;
  variantChange?: VariantChange;
  /** Audit names stay separate from stable object field IDs. */
  historical: {
    action: ActivityAction;
    group: EventGroup | null;
    changedFields: readonly ActivityField[];
  };
};

/** Ordinary watches retain audit vocabulary, including fields implied by task actions. */
export function objectActivityHistory(event: Pick<ObjectActivity, "action" | "changedFields">) {
  return {
    action: event.action,
    group: activityEventGroup[event.action],
    changedFields: eventChangedFields(event.action, event.changedFields),
  };
}

export function changedObjectEventFields(before: ObjectEventValues, after: ObjectEventValues) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (id) => !equalCellValues(before[id] ?? null, after[id] ?? null),
  );
}

/** The table audit is the receipt; its related row is the changed record. */
export function objectActivitySubjectSql(activity: {
  entityType: SQLWrapper;
  action: SQLWrapper;
  relatedEntityId: SQLWrapper;
  entityId: SQLWrapper;
}) {
  return sql<string>`case
    when ${activity.entityType}='table' and ${activity.action} in ('row_created','row_updated')
      then coalesce(${activity.relatedEntityId}, ${activity.entityId})
    else ${activity.entityId}
  end`;
}
