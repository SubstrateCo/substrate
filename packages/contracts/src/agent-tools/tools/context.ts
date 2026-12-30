import { activityActions, activityFields } from "../../activity/activity.ts";
import { contextEntityTypes, searchLabelIds } from "../../context/input.ts";
import { storedConversationKind } from "../../messaging/input.ts";
import { entityTypes, recordTypesWith } from "../../records/registry.ts";
import { taskPriorityValues, taskStatusValues } from "../../tasks/status.ts";
import { messageRecord } from "./links.ts";
import {
  actor,
  actorType,
  author,
  excerpt,
  id,
  messageRef,
  page,
  pageInput,
  timed,
  timestamp,
} from "./shared.ts";
import { z } from "zod";

const taskHit = z.object({
  type: z.literal("task"),
  id,
  title: z.string(),
  projectId: id,
  projectName: z.string(),
  status: z.enum(taskStatusValues),
  priority: z.enum(taskPriorityValues),
  dueDate: z.iso.date().nullable(),
  updatedAt: timestamp,
});
const projectHit = z.object({
  type: z.literal("project"),
  id,
  title: z.string(),
  archived: z.boolean().describe("An archived project is read-only: new work does not go there."),
  updatedAt: timestamp,
});
const searchableRecordTypes = recordTypesWith("search", true);
const recordHit = z.object({
  type: z.enum(searchableRecordTypes.filter((type) => type !== "task" && type !== "project")),
  id,
  title: z.string(),
  archived: z.boolean(),
  location: id.nullable(),
  locationTitle: z.string().nullable(),
  updatedAt: timestamp,
});

const notificationKind = z.enum(["mention", "reply", "message", "assignment"]);

export const contextTools = {
  list_responsible_records: {
    title: "List records you are responsible for",
    description:
      "Read your current work across enabled apps, grouped by record type: readable, active records assigned to you, not your owner. Each group has its own nextCursor: pass it as cursor with that entityType to continue.",
    readOnly: true,
    input: z
      .object({
        entityType: z.enum(entityTypes).optional(),
        cursor: id.optional(),
        limit: z.number().int().min(1).max(100).default(20),
      })
      .strict()
      .refine(({ cursor, entityType }) => !cursor || entityType, "Supply entityType with cursor."),
    output: z.object({
      groups: z.array(
        z.object({
          entityType: z.enum(entityTypes),
          items: z.array(z.object({ entityId: id, title: z.string(), location: id.nullable() })),
          nextCursor: id.nullable(),
        }),
      ),
    }),
  },
  list_notifications: {
    title: "List your owner's notifications",
    description:
      "Read your owner's notifications, newest first, one item per thread or record: mentions, replies, new messages and assignments. By default only what your owner has not seen yet. Use it when your owner asks what they missed or what needs them. Reading marks nothing as read. An item with agentCanOpen false comes from a source you cannot open: use it only to inform your owner, and never quote it where other people can read. Open the others with read_thread, or get_records for a record.",
    readOnly: true,
    input: z
      .object({
        unreadOnly: z
          .boolean()
          .default(true)
          .describe("true: only what your owner has not seen. false: read ones too."),
        kinds: z
          .array(notificationKind)
          .min(1)
          .max(4)
          .optional()
          .describe("Return only these kinds. Omit for all."),
        limit: z.number().int().min(1).max(20).default(20).describe("Items per page, 1 to 20."),
        cursor: z.string().max(200).optional().describe("nextCursor from the previous page."),
      })
      .strict(),
    output: page(
      z.object({
        kind: notificationKind,
        title: z.string(),
        createdAt: timestamp,
        read: z.boolean().describe("Whether your owner has seen the newest event."),
        count: z.number().int().describe("Events in this thread or record."),
        unreadCount: z.number().int(),
        actorName: z.string().nullable().describe("Who acted, for the newest event."),
        excerpt: z.string().nullable().describe("The newest message, shortened."),
        source: z.object({
          kind: z.string().describe("record, or the conversation kind."),
          name: z.string(),
          private: z.boolean().optional(),
        }),
        conversationId: id.nullable(),
        messageId: id.nullable(),
        threadId: id.nullable().describe("Root message of a thread reply."),
        entityId: id.nullable().describe("The record of a notification."),
        entityType: z.enum(contextEntityTypes).nullable(),
        location: id.nullable().describe("The container of a child record."),
        agentCanOpen: z
          .boolean()
          .describe("false: you cannot open the source. Do not quote it to others."),
      }),
    ),
  },
  list_activity: {
    title: "Read a record's change history",
    description:
      "Read a record's change history by people and agents, newest first, for every record kind that keeps history. label says what changed in words. source names the message that caused a change, when you can read it. This is not a history of communications with a person. An agent appears under a safe label, not its private name or ID.",
    readOnly: true,
    input: timed({ recordId: id, ...pageInput }),
    output: page(
      z
        .object({
          id,
          entityId: id,
          action: z.enum(activityActions),
          label: z.string(),
          changedFields: z.array(z.enum(activityFields)),
          createdAt: timestamp,
          actor: z.object({ type: actorType, displayName: z.string() }).strict(),
          relatedEntityId: id.optional(),
          source: messageRef.optional(),
          changes: z.object({ before: z.json(), after: z.json() }).optional(),
        })
        .strict(),
    ),
  },
  get_me: {
    title: "Get my identity",
    description:
      "Return your agent actor, your owner's actor and the current organization. Call it only when you need one of these IDs, for example to mention your owner.",
    readOnly: true,
    input: z.object({}).strict(),
    output: z.object({
      actor,
      owner: z.object({ id: id.nullable(), name: z.string() }),
      organization: z.object({ id: z.string(), name: z.string() }),
    }),
  },
  search: {
    title: "Search the workspace",
    description:
      'Find records, messages and conversations across enabled apps, newest first. By default (match content) every word must appear as a whole word or its start in a title, record text or message: "deplo fail" finds "the deploy failed". Not semantic. One call covers titles too, so do not repeat it with match name; use match name only for part of a name, such as a channel or a project whose name you half know. With type message and match content, since/until filter posting time and settled filters the thread root state; filters combine with AND. Deleted messages are never searched: their text is gone. A task hit has its status, due date and project. A message hit lists the records it references; open a message with read_thread and a record with get_records. Use list_conversations for recent activity or a DM by person, and list_assignees for people.',
    readOnly: true,
    input: timed({
      query: z
        .string()
        .trim()
        .max(200)
        .default("")
        .describe("1 to 3 distinctive words. Omit to search by labelIds alone."),
      labelIds: searchLabelIds.describe(
        "Only tasks and files with any of these active labels. Combine with query to narrow the results.",
      ),
      match: z
        .enum(["content", "name"])
        .default("content")
        .describe(
          "content (default): words in titles, record text and messages. name: part of a record or conversation name, ignoring case; finds named conversations and records whose name you know.",
        ),
      type: z
        .enum([...searchableRecordTypes, "message", "conversation"] as const)
        .optional()
        .describe(
          "Return only this type. message needs match content; conversation needs match name. Omit it unless the request clearly names one type; keep it on follow-ups.",
        ),
      cursor: pageInput.cursor,
      limit: z.number().int().min(1).max(50).default(20).describe("Results per page, 1 to 50."),
      settled: z
        .boolean()
        .optional()
        .describe(
          "Messages only: true for settled threads, false for open threads. Omit for both. Replies use their root's state.",
        ),
    })
      .refine(({ query, labelIds }) => !!query || !!labelIds, {
        message: "Supply a search query or labelIds.",
        path: ["query"],
      })
      .refine(({ type, labelIds }) => !labelIds || !type || type === "task" || type === "file", {
        message: 'With labelIds, omit type or choose "task" or "file".',
        path: ["type"],
      })
      .refine(
        (value) =>
          (value.since === undefined && value.until === undefined && value.settled === undefined) ||
          (value.type === "message" && value.match === "content"),
        'since, until and settled require type "message" and match "content".',
      ),
    output: page(
      z.discriminatedUnion("type", [
        taskHit,
        projectHit,
        recordHit,
        z.object({
          type: z.literal("message"),
          id,
          conversationId: id,
          threadId: id.nullable(),
          author,
          ...excerpt,
          createdAt: timestamp,
          records: z.array(messageRecord),
        }),
        z.object({
          type: z.literal("conversation"),
          id,
          title: z.string(),
          kind: storedConversationKind,
          lastActivityAt: timestamp,
        }),
      ]),
    ),
  },
  list_assignees: {
    title: "List assignees",
    description:
      "Find people by name for assignments, mentions or sharing. With projectId, assignable false means they need project access first; share it when your owner asked you to assign them work.",
    readOnly: true,
    input: z
      .object({
        projectId: id
          .optional()
          .describe("Adds assignable for this project. Omit to list everyone in the workspace."),
        query: z
          .string()
          .trim()
          .max(200)
          .optional()
          .describe("Return only names that contain this text, ignoring case."),
      })
      .strict(),
    output: z.object({
      items: z.array(
        actor.extend({
          assignable: z
            .boolean()
            .optional()
            .describe(
              "Only with projectId. False: share the project with this person before you assign them.",
            ),
        }),
      ),
    }),
  },
} as const;
