import type { AgentAvatarCode } from "../agents/avatar.ts";
import {
  calendarEventActivityFieldLabels,
  calendarEventActivityFields,
} from "../calendar/activity.ts";
import {
  contactActivityActions,
  contactActivityGroups,
  contactActivityLabels,
} from "../contacts/activity.ts";
import { crmActivityActions, crmActivityGroups, crmActivityLabels } from "../crm/activity.ts";
import type { ActorType, EntityType } from "../records/registry.ts";
import {
  tableActivityActions,
  tableActivityGroups,
  tableActivityLabels,
} from "../tables/activity.ts";
import {
  taskActivityActionFields,
  taskActivityActions,
  taskActivityFieldLabels,
  taskActivityFields,
  taskActivityGroups,
  taskActivityLabels,
  taskFieldActivityFields,
  taskFieldActivityLabels,
  taskSharedActivityLabels,
} from "../tasks/activity.ts";
import { utcTimestamp } from "../timestamps.ts";
import { organizationId } from "../workspace.ts";
import type { ActivityEventGroup } from "./groups.ts";
import { z } from "zod";

/** Actions that every record type can record. Each domain adds its own next to its records. */
const sharedActivityActions = [
  "created",
  "updated",
  "archived",
  "restored",
  "shared",
  "unshared",
  /** A person linked a message to the record. The event names the message. */
  "discussion_linked",
  "discussion_unlinked",
  "context_linked",
  "context_unlinked",
  /** A workflow created the record from a message. The event names the message. */
  "created_from_message",
] as const;

export const activityActions = [
  ...sharedActivityActions,
  ...taskActivityActions,
  ...crmActivityActions,
  ...contactActivityActions,
  ...tableActivityActions,
] as const;
export type ActivityAction = (typeof activityActions)[number];

const sharedActivityLabels = {
  created: "Created record",
  updated: "Updated record",
  archived: "Archived record",
  restored: "Restored record",
  shared: "Changed record access",
  unshared: "Removed record access",
  discussion_linked: "Linked discussion",
  discussion_unlinked: "Unlinked discussion",
  context_linked: "Linked related record",
  context_unlinked: "Unlinked related record",
  created_from_message: "Created from a discussion",
} as const satisfies Record<(typeof sharedActivityActions)[number], string>;

/** Access changes are never subscribable: null. */
const sharedActivityGroups = {
  created: "lifecycle",
  updated: "content",
  archived: "lifecycle",
  restored: "lifecycle",
  shared: null,
  unshared: null,
  discussion_linked: "related",
  discussion_unlinked: "related",
  context_linked: "related",
  context_unlinked: "related",
  created_from_message: "lifecycle",
} as const satisfies Record<(typeof sharedActivityActions)[number], ActivityEventGroup | null>;

/** The event group of each action that agent subscriptions match on. Null: never matched. */
export const activityEventGroup: Record<ActivityAction, ActivityEventGroup | null> = {
  ...sharedActivityGroups,
  ...taskActivityGroups,
  ...crmActivityGroups,
  ...contactActivityGroups,
  ...tableActivityGroups,
};

const activityLabels = {
  ...sharedActivityLabels,
  ...taskActivityLabels,
  ...crmActivityLabels,
  ...contactActivityLabels,
  ...tableActivityLabels,
} as const satisfies Record<ActivityAction, string>;

/** Field names an event stores instead of values, so history never copies record content. */
const recordActivityFields = [
  "name",
  "website",
  "domain",
  "summary",
  "displayName",
  "givenName",
  "familyName",
  "notes",
  "middleName",
  "namePrefix",
  "nameSuffix",
  "nickname",
  "title",
  "company",
  "contacts",
  "primaryContact",
  "stage",
  "amount",
  "currency",
  "expectedCloseDate",
  "outcome",
  "lostReason",
  "owner",
  "identifier",
  "address",
  "url",
  "affiliation",
  "role",
  "kind",
  "occurredAt",
  "endedAt",
  "sharing",
  "folder",
] as const;

export const activityFields = [
  ...recordActivityFields,
  ...taskFieldActivityFields,
  ...taskActivityFields,
  ...calendarEventActivityFields,
] as const;
export type ActivityField = (typeof activityFields)[number];

/** The field that an action changes when the action itself names it, such as a title change. */
export const activityActionField: Partial<Record<ActivityAction, ActivityField>> =
  taskActivityActionFields;

/** The fields an event changed: the ones it stores, and the one its action names. */
export function eventChangedFields(
  action: ActivityAction,
  changedFields: readonly ActivityField[],
): readonly ActivityField[] {
  const named = activityActionField[action];
  return named && !changedFields.includes(named) ? [...changedFields, named] : changedFields;
}

export const activityFieldLabels = {
  name: "Name",
  website: "Website",
  domain: "Domain",
  summary: "Summary",
  displayName: "Name",
  givenName: "Given name",
  familyName: "Family name",
  middleName: "Middle name",
  namePrefix: "Name prefix",
  nameSuffix: "Name suffix",
  nickname: "Nickname",
  notes: "Notes",
  title: "Title",
  company: "Company",
  contacts: "Contacts",
  primaryContact: "Primary contact",
  stage: "Stage",
  amount: "Amount",
  currency: "Currency",
  expectedCloseDate: "Expected close date",
  outcome: "Outcome",
  lostReason: "Lost reason",
  owner: "Responsible owner",
  identifier: "Contact method",
  address: "Address",
  url: "Website",
  affiliation: "Company affiliation",
  role: "Role",
  kind: "Kind",
  occurredAt: "Occurrence time",
  endedAt: "End time",
  sharing: "Access",
  folder: "Folder",
  ...taskFieldActivityLabels,
  ...taskActivityFieldLabels,
  ...calendarEventActivityFieldLabels,
} as const satisfies Record<ActivityField, string>;

/** Labels a record type uses for shared actions instead of the generic ones. */
const typeLabels: Partial<Record<EntityType, Partial<Record<ActivityAction, string>>>> = {
  task: taskSharedActivityLabels,
};

/**
 * The English text for an event. A task link names its relation, as in "Link added: Blocks".
 * Other changed fields are left to the reader, who may list them.
 */
export function activityLabel(
  entityType: EntityType,
  action: ActivityAction,
  changedFields: readonly ActivityField[] = [],
) {
  const label = typeLabels[entityType]?.[action] ?? activityLabels[action];
  if ((action === "link_added" || action === "link_removed") && changedFields[0])
    return `${label}: ${activityFieldLabels[changedFields[0]]}`;
  return label;
}

const messageReference = z.strictObject({ conversationId: z.uuid(), messageId: z.uuid() });
export const activityInput = z.strictObject({
  entityId: z.uuid(),
  action: z.enum(activityActions),
  changedFields: z.array(z.enum(activityFields)).max(activityFields.length).optional(),
  relatedEntityId: z.uuid().optional(),
  /** The message the event is about. Readers who cannot read it do not see the event. */
  message: messageReference.optional(),
  /** The write request that made the change, so a retry can find what it changed. */
  requestId: z.uuid().optional(),
  /** Values before and after the change, for audited records such as tables. */
  changes: z.strictObject({ before: z.unknown(), after: z.unknown() }).optional(),
});
export const activityCursor = z.strictObject({
  createdAt: utcTimestamp,
  id: z.uuid(),
});
export const activityPageOptions = z.strictObject({
  limit: z.number().int().min(1).max(100).optional(),
  before: activityCursor.optional(),
});
export const activityList = z
  .object({
    organizationId,
    entityId: z.uuid(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    beforeCreatedAt: utcTimestamp.optional(),
    beforeId: z.uuid().optional(),
  })
  .refine(
    (v) => Boolean(v.beforeCreatedAt) === Boolean(v.beforeId),
    "Supply both activity cursor fields.",
  );

export type ActivityInput = z.infer<typeof activityInput>;
export type ActivityPageOptions = z.infer<typeof activityPageOptions>;
export type ActivityCursor = z.infer<typeof activityCursor>;
export type ActivityActor = {
  type: ActorType;
  displayName: string;
  /** A person's picture. Agents have none here. */
  image: string | null;
  /** The acting agent's avatar, not their owner's picture. */
  avatar?: AgentAvatarCode | null;
};
/** The message an event is about, shown only to readers of its conversation. */
type ActivitySource = {
  messageId: string;
  conversationId: string;
  threadId: string | null;
  conversationName: string | null;
};
export type Activity = {
  id: string;
  entityId: string;
  action: ActivityAction;
  /** English text for the action, from `activityLabel`. */
  label: string;
  changedFields: ActivityField[];
  createdAt: string;
  actor: ActivityActor;
  relatedEntityId?: string;
  source?: ActivitySource;
};
export type ActivityPage = {
  items: Activity[];
  nextCursor: ActivityCursor | null;
};
