import {
  activityEventGroup,
  eventChangedFields,
  type ActivityAction,
  type ActivityField,
  type EventGroup,
} from "@substrate/contracts/activity";
import type { EntityType } from "@substrate/contracts/records";

import { sql, type SQLWrapper } from "drizzle-orm";
import { z } from "zod";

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
};

export const objectEventValues = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(z.uuid())]),
);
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
    (id) => JSON.stringify(before[id] ?? null) !== JSON.stringify(after[id] ?? null),
  );
}

/** Row audit IDs remain the receipt identity; the related row is the lineage subject. */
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
