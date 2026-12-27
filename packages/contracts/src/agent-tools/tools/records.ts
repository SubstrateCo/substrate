import { contextEntityTypes } from "../../context/input.ts";
import { libraryRecord } from "../../files/library.ts";
import { archivableTypes, deletableTypes, shareableTypes } from "../../records/registry.ts";
import { relationDirections } from "../../records/relations.ts";
import { taskLinkRelations } from "../../tasks/links.ts";
import { calendarTools, calendarEventDetail } from "./calendar.ts";
import { companyDetail, contactDetail } from "./customer-results.ts";
import { fileRefsOmittedByOlderServers } from "./files.ts";
import { interfaceRecordDetail, interfaceShareReview } from "./interfaces.ts";
import { linkedRecordDetail } from "./links.ts";
import { channelRecordDetail } from "./messaging.ts";
import { recordMetadata } from "./object-metadata.ts";
import { recordBatch } from "./record-batch.ts";
import { actorType, id, level, page, requestId, timestamp } from "./shared.ts";
import { tableRecordDetail, tableRowDetail } from "./tables.ts";
import { taskResult, projectResult } from "./tasks.ts";
import { z } from "zod";

/** Domain detail schemas also describe the results of writes in their apps. */
const recordDetails = {
  channel: channelRecordDetail,
  task: taskResult,
  project: projectResult,
  contact: linkedRecordDetail.extend({ record: contactDetail }),
  company: linkedRecordDetail.extend({ record: companyDetail }),
  table: tableRecordDetail,
  table_row: tableRowDetail,
  calendar_event: calendarEventDetail,
  file: libraryRecord,
  file_folder: libraryRecord,
  interface: interfaceRecordDetail,
};
export type RecordDetail<Type extends keyof typeof recordDetails> = z.output<
  (typeof recordDetails)[Type]
>;
const header = {
  metadata: recordMetadata.optional(),
  attachments: fileRefsOmittedByOlderServers,
  recordId: id,
  title: z.string(),
  archived: z.boolean(),
  location: id.nullable(),
  responsibleActorEntityId: id.nullable(),
  createdByActorEntityId: id.nullable(),
  createdAt: timestamp,
};
const record = <Type extends string, Detail extends z.ZodType>(type: Type, detail: Detail) =>
  z.object({ ...header, type: z.literal(type), detail });

const relatedRecord = z.object({
  entityType: z.enum(contextEntityTypes),
  entityId: id,
  title: z.string(),
  archived: z.boolean(),
  location: id.nullable(),
  relation: z.string(),
  direction: z.enum(relationDirections),
  fieldId: id.optional(),
  label: z.string().optional(),
  description: z.string().optional(),
  note: z.string().optional(),
});
const linkEntry = z.strictObject({
  recordId: id.describe("The record that gets the link. Needs edit access."),
  otherRecordId: id
    .optional()
    .describe("The other record. Needs view access. Set this or messageId, not both."),
  messageId: id
    .optional()
    .describe("A workspace message to link to the record instead of another record."),
  relation: z
    .enum(["related_to", ...taskLinkRelations.filter((relation) => relation !== "related_to")])
    .default("related_to")
    .describe(
      "related_to (default) for any two records. Between two tasks also blocks | blocked_by | duplicates | duplicated_by, read from recordId to otherRecordId: blocked_by means otherRecordId must finish first. A link never changes a status.",
    ),
});
const linkInput = z
  .strictObject({
    requestId,
    ...linkEntry.partial().shape,
    relation: linkEntry.shape.relation.unwrap().optional(),
    links: recordBatch(linkEntry).optional(),
  })
  .refine(
    (input) =>
      input.links
        ? input.recordId === undefined &&
          input.otherRecordId === undefined &&
          input.messageId === undefined &&
          input.relation === undefined
        : input.recordId !== undefined,
    "Supply either links or the single recordId and link fields, not both.",
  );
const linkTargets = [
  { field: "recordId", access: "edit", type: contextEntityTypes },
  { field: "otherRecordId", access: "view", type: contextEntityTypes },
  { field: "messageId", access: "message" },
] as const;
const recordIds = recordBatch(id).refine(
  (ids) => new Set(ids).size === ids.length,
  "Supply each record ID only once.",
);
const accessRequest = z.strictObject({
  recordId: id,
  level: level.default("view"),
  reason: z.string().trim().min(1).max(2000),
});
const accessResult = z.object({
  accessRequestId: id.nullable(),
  status: z.enum(["pending", "already_granted"]),
});
const fullRecord = z.discriminatedUnion("type", [
  record("channel", channelRecordDetail),
  record("task", recordDetails.task),
  record("project", recordDetails.project),
  record("contact", recordDetails.contact),
  record("company", recordDetails.company),
  record("table", recordDetails.table),
  record("table_row", recordDetails.table_row),
  record("calendar_event", recordDetails.calendar_event),
  record("calendar", calendarTools.list_calendars.output.shape.items.element),
  record("file", libraryRecord),
  record("file_folder", libraryRecord),
  record("interface", interfaceRecordDetail),
]);
const recordHeader = z
  .strictObject({
    ...header,
    type: z.enum([
      "channel",
      "task",
      "project",
      "contact",
      "company",
      "table",
      "table_row",
      "calendar_event",
      "calendar",
      "file",
      "file_folder",
      "interface",
    ]),
  })
  .omit({ attachments: true });
const readRecord = z.union([fullRecord, recordHeader]);
const share = z.strictObject({
  recordId: id,
  actorId: id.describe("A person's actor ID."),
  level: level
    .nullable()
    .describe(
      "view | comment | edit | owner, or null to remove access. Omit comment from new file and folder shares; they have no discussions.",
    ),
});
const shareResult = share.extend({
  shared: z
    .boolean()
    .optional()
    .describe("False means no grant was changed; resolve the review first."),
  review: interfaceShareReview
    .optional()
    .describe(
      "Source access review for a saved view. A required missing source blocks sharing; optional missing sources limit the view. No source access is granted.",
    ),
});

export const recordTools = {
  request_access: {
    title: "Request access for your owner",
    description:
      "Ask a resource's owners to give your human owner access in this workspace. Supply recordId, level (view by default), and reason, or requests with 1–100 such entries. The whole batch succeeds or nothing changes; batch results are requests in input order. Agents inherit their owner's access. For a child record, this requests access to its sharing container. Owners approve or deny in Inbox Focus; your owner receives the result in Inbox Updates. No access is granted by this call. One pending request per person and container; repeating it does not send another notification. Works for shareable records, not conversations or personal integrations. Do not guess IDs or poll for approval.",
    readOnly: false,
    idempotent: true,
    // Requests must work without read access. The result contains no private record metadata.
    targets: [],
    input: z
      .strictObject({
        requestId,
        ...accessRequest.partial().shape,
        level: level.optional(),
        requests: recordBatch(accessRequest, "recordId").optional(),
      })
      .refine(
        (input) =>
          input.requests
            ? input.recordId === undefined &&
              input.level === undefined &&
              input.reason === undefined
            : input.recordId !== undefined && input.reason !== undefined,
        "Supply either requests or recordId, reason and optional level, not both.",
      ),
    output: z.union([
      accessResult,
      z.object({ requests: z.array(accessResult.extend({ recordId: id })) }),
    ]),
  },
  get_record: {
    title: "Read a record",
    description:
      "Open recordId, or recordIds with 1–100 distinct IDs. Batch results are records in input order; any inaccessible record fails the call. Returns a common header and the type's full payload in detail. Set projection to header to skip detail and attachments. Links in the detail are previews; page the rest with list_related. Set includeMetadata for definitions, versions and scalar extension values. metadata.relations contains visible people, linked records and read-only lookup lists. Missing references do not imply an empty field. Use only fields accepted by the chosen write tool.",
    readOnly: true,
    input: z
      .strictObject({
        recordId: id.optional(),
        recordIds: recordIds.optional(),
        projection: z.enum(["full", "header"]).optional(),
        includeMetadata: z.boolean().optional(),
      })
      .refine(
        (input) => (input.recordId !== undefined) !== (input.recordIds !== undefined),
        "Supply recordId or recordIds, not both.",
      ),
    output: z.union([readRecord, z.object({ records: z.array(readRecord) })]),
  },
  list_related: {
    title: "Read related context",
    description:
      "Read the structure, contextual links and messages around a record. Structure preserves each field reference, with fieldId, a directional label when defined, direction, and any description or note. Set fieldId to read only that field's structure references in either direction. messages holds every linked message and discussion. Each group has its own nextCursor: name that group and pass its cursor to continue.",
    readOnly: true,
    input: z.strictObject({
      recordId: id,
      group: z.enum(["structure", "links", "messages"]).optional(),
      fieldId: id.optional().describe("Filter structure by its stable field ID."),
      cursor: z.string().max(2000).optional(),
      limit: z.number().int().min(1).max(100).default(50),
    }),
    output: z.object({
      structure: page(relatedRecord).optional(),
      links: page(relatedRecord).optional(),
      messages: page(
        z.object({
          messageId: id,
          conversationId: id,
          conversationName: z.string().nullable(),
          discussionType: z.string().nullable(),
          body: z.string(),
          deletedAt: timestamp.nullable(),
          threadId: id.nullable(),
          authorName: z.string(),
          authorType: actorType,
          createdAt: timestamp,
          replyCount: z.number(),
          purpose: z.enum(["source", "mention", "association", "discussion"]),
        }),
      ).optional(),
    }),
  },
  link_records: {
    title: "Link records",
    description:
      "Link a record to another record (otherRecordId) or to a workspace message (messageId). Supply the single link fields or links with 1–100 entries. The whole batch succeeds or nothing changes; batch results are links in input order. relation defaults to related_to; between two tasks it can also say that one blocks or duplicates the other. Needs edit access on recordId and read access on the other end. A link grants no access, sends no notification and wakes no agent.",
    readOnly: false,
    idempotent: true,
    targets: [
      ...linkTargets,
      ...linkTargets.map((target) => ({ ...target, field: `links[].${target.field}` })),
    ],
    input: linkInput,
    output: z.union([
      z.object({ linked: z.boolean() }),
      z.object({ links: z.array(linkEntry.extend({ linked: z.boolean() })) }),
    ]),
  },
  unlink_records: {
    title: "Unlink records",
    description:
      "Remove a link that link_records can make: the same recordId, otherRecordId or messageId, and relation, or links with 1–100 such entries. The whole batch succeeds or nothing changes; batch results are links in input order. Structure, source links and mentions stay unchanged.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    targets: [
      ...linkTargets,
      ...linkTargets.map((target) => ({ ...target, field: `links[].${target.field}` })),
    ],
    input: linkInput,
    output: z.union([
      z.object({ linked: z.boolean() }),
      z.object({ links: z.array(linkEntry.extend({ linked: z.boolean() })) }),
    ]),
  },
  archive_records: {
    targets: [{ field: "recordIds[]", access: "edit", type: archivableTypes }],
    title: "Archive or restore records",
    description: `Archive one or more records, or restore them with archived false. Works for ${archivableTypes.join(", ")}; types may be mixed. The whole batch succeeds or nothing changes. An archived record keeps its history but takes no new links. An archived task, and an archived project with all its tasks, are read-only. Archived channels block new messages, calls and agent turns; existing calls and agent turns can finish. Projects and channels need owner access; the others need edit access.`,
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: z.strictObject({
      requestId,
      recordIds,
      archived: z.boolean().describe("true archives the record; false restores it."),
    }),
    output: z.object({ recordIds: z.array(id), archived: z.boolean() }),
  },
  delete_records: {
    targets: [{ field: "recordIds[]", access: "view", type: deletableTypes }],
    title: "Delete records",
    description: `Delete one or more records of the same recordType for good, in one owner-approved batch. Works for ${deletableTypes.join(", ")}. Supply explicit IDs, all matching recordType. A task goes with its subtasks. A project must be archived first, goes with all its tasks, and needs owner access. Files and empty folders need owner access. The whole batch succeeds or nothing is deleted. The call returns APPROVAL_PENDING, and the result arrives in a later turn. Do not retry it.`,
    readOnly: false,
    destructive: true,
    approval: "owner",
    input: z.strictObject({
      requestId,
      recordType: z.enum(deletableTypes),
      recordIds,
    }),
    output: z.object({
      deleted: z.literal(true),
      recordType: z.enum(deletableTypes),
      recordIds: z.array(id),
    }),
  },
  share_record: {
    targets: [
      { field: "recordId", access: "owner", type: shareableTypes, replay: false },
      { field: "shares[].recordId", access: "owner", type: shareableTypes, replay: false },
    ],
    shows: [
      { field: "review.missing[].tableId", type: "table" },
      { field: "results[].review.missing[].tableId", type: "table" },
    ],
    title: "Share a record or remove access",
    description: `Give a person view, comment, edit or owner access to a record, change their level, or remove their direct access with level null. Use recordId, actorId and level for one change, or shares (up to 100 record/person/level items) for an atomic batch; do not mix forms. Batch results follow input order. Any failure or blocked required source review changes no grants. Works for ${shareableTypes.join(", ")}; everyone in the workspace already reads contacts and companies. Share only with people, never with agents: agents use their owner's access. Find a person's actor ID with list_assignees. Removing access keeps the last owner, and a person assigned to a task keeps access to its project until reassigned. Needs owner access.`,
    readOnly: false,
    idempotent: true,
    input: z
      .strictObject({
        requestId,
        recordId: share.shape.recordId.optional(),
        actorId: share.shape.actorId.optional(),
        level: share.shape.level.optional(),
        shares: recordBatch(share)
          .refine(
            (items) =>
              new Set(items.map((item) => `${item.recordId}:${item.actorId}`)).size ===
              items.length,
            "Supply each record and person pair only once.",
          )
          .optional(),
      })
      .refine(
        (input) =>
          input.shares
            ? input.recordId === undefined &&
              input.actorId === undefined &&
              input.level === undefined
            : input.recordId !== undefined &&
              input.actorId !== undefined &&
              input.level !== undefined,
        "Supply shares, or recordId, actorId and level; do not mix the forms.",
      ),
    output: z.union([shareResult, z.object({ results: z.array(shareResult) })]),
  },
} as const;
