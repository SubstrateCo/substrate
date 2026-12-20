import { contextEntityTypes } from "../../context/input.ts";
import { libraryRecord } from "../../files/library.ts";
import { recordTypesWith } from "../../records/registry.ts";
import { relationDirections } from "../../records/relations.ts";
import { taskLinkRelations } from "../../tasks/links.ts";
import { calendarTools, calendarEventDetail } from "./calendar.ts";
import { companyDetail, contactDetail, dealDetail } from "./customer-results.ts";
import { fileRefsOmittedByOlderServers } from "./files.ts";
import { interfaceRecordDetail } from "./interfaces.ts";
import { linkedRecordDetail } from "./links.ts";
import { channelRecordDetail } from "./messaging.ts";
import { recordMetadata } from "./object-metadata.ts";
import { actorType, id, jsonRecord, level, page, requestId, timestamp } from "./shared.ts";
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
  deal: linkedRecordDetail.extend({ record: dealDetail }),
  contact_interaction: jsonRecord,
  table: tableRecordDetail,
  table_row: tableRowDetail,
  interface: interfaceRecordDetail,
  calendar_event: calendarEventDetail,
  file: libraryRecord,
  file_folder: libraryRecord,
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
});
const linkInput = z.strictObject({
  requestId,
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
const linkTargets = [
  { field: "recordId", access: "edit", type: contextEntityTypes },
  { field: "otherRecordId", access: "view", type: contextEntityTypes },
  { field: "messageId", access: "message" },
] as const;
/** Record types each generic verb accepts. The handler names the right tool for any other type. */
export const archivableTypes = recordTypesWith("archive", true);
export const deletableTypes = recordTypesWith("delete", true);
export const shareableTypes = recordTypesWith("share", true);

export const recordTools = {
  request_access: {
    title: "Request access for your owner",
    description:
      "Ask a resource's owners to give your human owner access in this workspace. Agents inherit their owner's access. Supply a known record ID, the needed level (view by default), and a short reason. For a child record, this requests access to its sharing container. Owners approve or deny in Inbox Focus; your owner receives the result in Inbox Updates. No access is granted by this call. One pending request per person and container; repeating it does not send another notification. Works for shareable records, not conversations or personal integrations. Do not guess IDs or poll for approval.",
    readOnly: false,
    idempotent: true,
    agentOnly: true,
    // Requests must work without read access. The result contains no private record metadata.
    targets: [],
    input: z.strictObject({
      requestId,
      recordId: id,
      level: level.default("view"),
      reason: z.string().trim().min(1).max(2000),
    }),
    output: z.object({
      accessRequestId: id.nullable(),
      status: z.enum(["pending", "already_granted"]),
    }),
  },
  get_record: {
    title: "Read a record",
    description:
      "Open a record by its ID. Returns a common header and the type's full payload in detail. Links in the detail are previews; page the rest with list_related. Set includeMetadata only when you need shared field definitions and schema revisions. Metadata describes schema capabilities, not access grants or extra write-tool inputs; use only fields accepted by the chosen write tool.",
    readOnly: true,
    input: z.strictObject({ recordId: id, includeMetadata: z.boolean().optional() }),
    output: z.discriminatedUnion("type", [
      record("channel", channelRecordDetail),
      record("task", recordDetails.task),
      record("project", recordDetails.project),
      record("contact", recordDetails.contact),
      record("company", recordDetails.company),
      record("deal", recordDetails.deal),
      record("contact_interaction", recordDetails.contact_interaction),
      record("table", recordDetails.table),
      record("table_row", recordDetails.table_row),
      record("interface", recordDetails.interface),
      record("calendar_event", recordDetails.calendar_event),
      record("calendar", calendarTools.list_calendars.output.shape.items.element),
      record("file", libraryRecord),
      record("file_folder", libraryRecord),
    ]),
  },
  list_related: {
    title: "Read related context",
    description:
      "Read the structure, contextual links and messages around a record. messages holds every message linked to the record (source, mention, association) and its discussion; a record read shows only the newest few. Each group has its own nextCursor: name that group and pass its cursor to continue.",
    readOnly: true,
    input: z.strictObject({
      recordId: id,
      group: z.enum(["structure", "links", "messages"]).optional(),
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
      "Link a record to another record (otherRecordId) or to a workspace message (messageId). relation defaults to related_to; between two tasks it can also say that one blocks or duplicates the other. Needs edit access on recordId and read access on the other end. A link grants no access, sends no notification and wakes no agent.",
    readOnly: false,
    idempotent: true,
    targets: linkTargets,
    input: linkInput,
    output: z.object({ linked: z.boolean() }),
  },
  unlink_records: {
    title: "Unlink records",
    description:
      "Remove a link that link_records can make: the same recordId, otherRecordId or messageId, and relation. Structure, source links and mentions stay unchanged.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    targets: linkTargets,
    input: linkInput,
    output: z.object({ linked: z.boolean() }),
  },
  archive_record: {
    targets: [{ field: "recordId", access: "edit", type: archivableTypes }],
    title: "Archive or restore a record",
    description: `Archive a record, or restore it with archived false. Works for ${archivableTypes.join(", ")}. An archived record keeps its history but takes no new links. An archived task, and an archived project with all its tasks, are read-only. Archived channels block new messages, calls and agent turns; existing calls and agent turns can finish. Projects and channels need owner access; the others need edit access.`,
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: z.strictObject({
      requestId,
      recordId: id,
      archived: z.boolean().describe("true archives the record; false restores it."),
    }),
    output: z.object({ recordId: id, type: z.enum(archivableTypes), archived: z.boolean() }),
  },
  delete_records: {
    targets: [{ field: "recordIds[]", access: "view", type: deletableTypes }],
    title: "Delete records",
    description: `Delete one or more records of the same recordType for good, in one owner-approved batch. Works for ${deletableTypes.join(", ")}. Supply explicit IDs, all matching recordType. A task goes with its subtasks. A project must be archived first, goes with all its tasks, and needs owner access. Files and empty folders need owner access. A table goes with all its rows, and an interface with all its versions; both need owner access. You can delete an interaction your owner wrote, or any interaction when your owner is an organization admin. The whole batch succeeds or nothing is deleted. The call returns APPROVAL_PENDING, and the result arrives in a later turn. Do not retry it.`,
    readOnly: false,
    destructive: true,
    approval: "owner",
    input: z.strictObject({
      requestId,
      recordType: z.enum(deletableTypes),
      recordIds: z
        .array(id)
        .min(1)
        .max(100)
        .refine((ids) => new Set(ids).size === ids.length, "Supply each record ID only once."),
    }),
    output: z.object({
      deleted: z.literal(true),
      recordType: z.enum(deletableTypes),
      recordIds: z.array(id),
    }),
  },
  share_record: {
    targets: [{ field: "recordId", access: "owner", type: shareableTypes, replay: false }],
    title: "Share a record or remove access",
    description: `Give a person view, comment, edit or owner access to a record, change their level, or remove their direct access with level null. Works for ${shareableTypes.join(", ")}; everyone in the workspace already reads contacts and companies. Share only with people, never with agents: agents use their owner's access. Find a person's actor ID with list_assignees. Removing access keeps the last owner, and a person assigned to a task keeps access to its project until reassigned. Needs owner access.`,
    readOnly: false,
    idempotent: true,
    agentOnly: true,
    input: z.strictObject({
      requestId,
      recordId: id,
      actorId: id.describe("A person's actor ID."),
      level: level.nullable().describe("view | comment | edit | owner, or null to remove access."),
    }),
    output: z.object({ recordId: id, actorId: id, level: level.nullable() }),
  },
} as const;
