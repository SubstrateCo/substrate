import { contextTargetTypes } from "../../context/input.ts";
import { calendarTools, calendarEventDetail } from "./calendar.ts";
import { companyRecordDetail } from "./companies.ts";
import { contactRecordDetail, interactionRecordDetail } from "./contacts.ts";
import { crmRecordDetail } from "./crm.ts";
import { fileRefsOmittedByOlderServers } from "./files.ts";
import { interfaceRecordDetail } from "./interfaces.ts";
import { id, requestId, timestamp } from "./shared.ts";
import { tableRecordDetail, tableRowDetail } from "./tables.ts";
import { taskResult, projectResult } from "./tasks.ts";
import { z } from "zod";

/** Domain detail schemas also describe the results of writes in their apps. */
const recordDetails = {
  task: taskResult,
  project: projectResult,
  contact: contactRecordDetail,
  company: companyRecordDetail,
  deal: crmRecordDetail,
  contact_interaction: interactionRecordDetail,
  table: tableRecordDetail,
  table_row: tableRowDetail,
  interface: interfaceRecordDetail,
  calendar_event: calendarEventDetail,
};
export type RecordDetail<Type extends keyof typeof recordDetails> = z.output<
  (typeof recordDetails)[Type]
>;
const header = {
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
  entityType: z.enum(contextTargetTypes),
  entityId: id,
  title: z.string(),
  archived: z.boolean(),
  location: id.nullable(),
  relation: z.string(),
  direction: z.enum(["none", "incoming", "outgoing"]),
});
const relatedPage = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() }).optional();
const pair = { recordId: id, otherRecordId: id };
const linkTargets = [
  { field: "recordId", access: "edit", type: contextTargetTypes },
  { field: "otherRecordId", access: "view", type: contextTargetTypes },
] as const;

export const recordTools = {
  get_record: {
    title: "Read a record",
    description:
      "Open a record by its ID. Returns its common header and the full detail payload for its type in detail. Related links in the detail are previews; use list_related to page through structure, links and messages. Reading grants no access.",
    readOnly: true,
    input: z.strictObject({ recordId: id }),
    output: z.discriminatedUnion("type", [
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
    ]),
  },
  list_related: {
    title: "Read related context",
    description:
      "Read the structure, contextual links and messages around a record. All endpoints must be readable. Each group has its own nextCursor: name that group and pass its cursor to continue. Linking never grants access.",
    readOnly: true,
    input: z.strictObject({
      recordId: id,
      group: z.enum(["structure", "links", "messages"]).optional(),
      cursor: z.string().max(2000).optional(),
      limit: z.number().int().min(1).max(100).default(50),
    }),
    output: z.object({
      structure: relatedPage(relatedRecord),
      links: relatedPage(relatedRecord),
      messages: relatedPage(
        z.object({
          messageId: id,
          conversationId: id,
          conversationName: z.string().nullable(),
          discussionType: z.string().nullable(),
          body: z.string(),
          deletedAt: timestamp.nullable(),
          threadId: id.nullable(),
          authorName: z.string(),
          authorType: z.enum(["human", "agent"]),
          createdAt: timestamp,
          replyCount: z.number(),
          purpose: z.enum(["source", "mention", "association", "discussion"]),
        }),
      ),
    }),
  },
  link_records: {
    title: "Link records",
    description:
      "Add a related_to contextual link between two records. Needs edit access on recordId and view access on otherRecordId. A link grants no access and sends no notification. Use the app's relation tool for dependencies or duplicates.",
    readOnly: false,
    idempotent: true,
    targets: linkTargets,
    input: z.strictObject({ ...pair, requestId }),
    output: z.object({ linked: z.boolean() }),
  },
  unlink_records: {
    title: "Unlink records",
    description:
      "Remove only the related_to contextual link between two records. Needs edit access on recordId and view access on otherRecordId. Structure, source links and other relation kinds stay unchanged.",
    readOnly: false,
    idempotent: true,
    targets: linkTargets,
    input: z.strictObject({ ...pair, requestId }),
    output: z.object({ linked: z.boolean() }),
  },
} as const;
