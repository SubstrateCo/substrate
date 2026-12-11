import { permissionLevels } from "../access/levels.ts";
import type { ActorType } from "../records/registry.ts";
import { createTaskFields } from "../tasks/input.ts";
import { utcTimestamp } from "../timestamps.ts";
import { exportFormat, recordListFields, workspaceInput } from "../workspace.ts";
import { crmReportFilters, currencyCode } from "./report-input.ts";
import { z } from "zod";

export const crmRecordKinds = ["company", "contact", "deal"] as const;
export type CrmRecordKind = (typeof crmRecordKinds)[number];
export type CrmInteractionRollupKind = Exclude<CrmRecordKind, "contact">;
export const ownerAccessDecision = z.enum(["require_existing_access", "keep_restricted"]);

export const crmList = workspaceInput.extend(recordListFields);
/** The pipeline board reads only open deals, so closed ones do not fill its pages. */
export const crmDealList = crmList.extend({ outcome: crmReportFilters.shape.outcome });
export type RecordArchiveFilter = z.output<typeof crmList>["archived"];
/** The open deals the pipeline board shows, at most this many in one read. */
export const crmBoardLimit = 1000;
export const crmBoard = workspaceInput.extend({ search: recordListFields.search });
export const crmRecord = workspaceInput.extend({ entityId: z.uuid() });
export const crmTimeline = crmRecord
  .extend({
    limit: z.coerce.number().int().min(1).max(100).optional(),
    beforeOccurredAt: utcTimestamp.optional(),
    beforeEntityId: z.uuid().optional(),
    mode: z.enum(["participants", "linked"]).default("participants"),
  })
  .refine(
    (value) => Boolean(value.beforeOccurredAt) === Boolean(value.beforeEntityId),
    "Supply both timeline cursor fields.",
  );
export type CrmTimelineMode = z.output<typeof crmTimeline>["mode"];
export const crmReport = workspaceInput.extend({
  ...crmReportFilters.shape,
  from: utcTimestamp,
  to: utcTimestamp,
});
export const dealFields = z.object({
  title: z.string().trim().min(1).max(300),
  companyEntityId: z.uuid().nullable().default(null),
  contactEntityIds: z.array(z.uuid()).max(100).default([]),
  primaryContactEntityId: z.uuid().nullable().default(null),
  stageId: z.uuid(),
  amount: z
    .string()
    .regex(/^\d{1,15}(\.\d{1,4})?$/)
    .nullable()
    .default(null),
  currency: currencyCode.nullable().default(null),
  expectedCloseDate: z.iso.date().nullable().default(null),
  summary: z.string().max(20000).default(""),
});
export const crmWrite = z.discriminatedUnion("action", [
  crmRecord.extend({ action: z.literal("revoke"), actorEntityId: z.uuid() }),
  workspaceInput.extend({
    action: z.literal("updateSettings"),
    defaultCurrency: currencyCode.nullable(),
  }),
  workspaceInput.extend({
    action: z.literal("createDeal"),
    requestId: z.uuid().optional(),
    ...dealFields.shape,
  }),
  crmRecord.extend({
    action: z.literal("assignOwner"),
    ownerActorEntityId: z.uuid(),
    expectedOwnerActorEntityId: z.uuid(),
    expectedVersion: z.number().int().min(1).optional(),
    accessDecision: ownerAccessDecision,
  }),
  crmRecord.extend({
    action: z.literal("updateDeal"),
    expectedVersion: z.number().int().min(1),
    ...dealFields.shape,
  }),
  crmRecord.extend({
    action: z.literal("transitionDeal"),
    expectedVersion: z.number().int().min(1),
    requestId: z.uuid(),
    stageId: z.uuid(),
    outcome: crmReportFilters.shape.outcome.unwrap(),
    lostReason: z.string().max(2000).nullable().default(null),
  }),
  crmRecord.extend({ action: z.literal("archive"), archived: z.boolean() }),
  crmRecord.extend({
    action: z.literal("createFollowUp"),
    requestId: z.uuid(),
    projectEntityId: z.uuid(),
    ...createTaskFields.shape,
    consentToTaskAudience: z.literal(true),
  }),
  workspaceInput.extend({
    action: z.literal("configureStages"),
    stages: z
      .array(z.object({ id: z.uuid().optional(), name: z.string().trim().min(1).max(100) }))
      .min(1)
      .max(20),
  }),
  crmRecord.extend({
    action: z.literal("share"),
    actorEntityId: z.uuid(),
    level: z.enum(permissionLevels),
  }),
]);
export type CrmWrite = z.output<typeof crmWrite>;
export type CrmAccessWrite = Extract<CrmWrite, { action: "assignOwner" | "share" | "revoke" }>;
export type DealOutcome = Extract<CrmWrite, { action: "transitionDeal" }>["outcome"];

const crmExport = workspaceInput.extend({
  kind: z.enum(["companies", "contacts", "deals"]),
  archived: recordListFields.archived,
  search: recordListFields.search,
  format: exportFormat.optional(),
});
export type CrmExport = z.output<typeof crmExport>;
export const crmRecordExport = crmExport.extend({ kind: z.literal("deals") });
export const contactsExport = crmExport.extend({
  kind: z.enum(["contacts", "companies"]).default("contacts"),
});
export type ContactsExport = z.output<typeof contactsExport>;

/** An actor from an authoritative current-organization response. */
export type RecordActor = {
  entityId: string;
  userId: string | null;
  type: ActorType;
};
