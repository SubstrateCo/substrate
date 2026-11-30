import { utcTimestamp } from "../timestamps.ts";
import { organizationId } from "../workspace.ts";
import { z } from "zod";

export const recordActivityActions = [
  "created",
  "updated",
  "stage_changed",
  "owner_changed",
  "discussion_linked",
  "discussion_unlinked",
  "context_linked",
  "context_unlinked",
  "interaction_created",
  "interaction_updated",
  "interaction_deleted",
  "follow_up_created",
  "shared",
  "unshared",
  "archived",
  "restored",
] as const;

export const recordActivityFields = [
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
  "account",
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
] as const;

export const recordActivityInput = z.strictObject({
  entityId: z.uuid(),
  action: z.enum(recordActivityActions),
  changedFields: z.array(z.enum(recordActivityFields)).max(recordActivityFields.length).optional(),
  relatedEntityId: z.uuid().optional(),
});
export const recordActivityCursor = z.strictObject({
  createdAt: utcTimestamp,
  id: z.uuid(),
});
export const recordActivityOptions = z.strictObject({
  limit: z.number().int().min(1).max(100).optional(),
  before: recordActivityCursor.optional(),
});
export const recordActivityList = z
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

export type RecordActivityInput = z.infer<typeof recordActivityInput>;
export type RecordActivityOptions = z.infer<typeof recordActivityOptions>;
export type RecordActivityCursor = z.infer<typeof recordActivityCursor>;
export type RecordActivity = {
  id: string;
  entityId: string;
  action: (typeof recordActivityActions)[number];
  changedFields: (typeof recordActivityFields)[number][];
  createdAt: string;
  actor: { type: "human" | "agent"; displayName: string };
  relatedEntityId?: string;
};
export type RecordActivityPage = {
  items: RecordActivity[];
  nextCursor: RecordActivityCursor | null;
};
