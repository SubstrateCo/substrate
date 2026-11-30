import {
  activityActions,
  activityCursor,
  activityFields,
  activityPageOptions,
} from "../../activity/activity.ts";
import { contextTargetTypes } from "../../context/input.ts";
import { storedConversationKind } from "../../messaging/input.ts";
import { entityTypes, recordTypesWith } from "../../records/registry.ts";
import { taskPriorityValues, taskStatusValues } from "../../tasks/status.ts";
import { messageRecord } from "./links.ts";
import { actor, author, excerpt, id, page, timestamp } from "./shared.ts";
import { z } from "zod";

const searchInput = <T extends readonly string[]>(types: T) =>
  z
    .object({
      query: z
        .string()
        .trim()
        .min(1)
        .max(200)
        .describe("1 to 3 distinctive words that appear in what you want to find."),
      type: z
        .enum(types)
        .optional()
        .describe(
          "Return only this type. Omit it unless the request clearly names one type; keep it on follow-ups.",
        ),
      cursor: z
        .string()
        .max(2000)
        .optional()
        .describe("nextCursor from the previous page. Keep the other inputs the same."),
      limit: z.number().int().min(1).max(50).default(20).describe("Results per page, 1 to 50."),
    })
    .strict();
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
      "Read your current work across enabled apps, grouped by record type. Returns only readable, active records assigned to you, not your owner. Each group has its own nextCursor: pass it as after with that entityType to continue. Open records with the read tool of their app.",
    readOnly: true,
    input: z
      .object({
        entityType: z.enum(entityTypes).optional(),
        after: id.optional(),
        limit: z.number().int().min(1).max(100).default(20),
      })
      .strict(),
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
    agentOnly: true,
    title: "List your owner's notifications",
    description:
      "Read your owner's notifications, newest first, one item per thread or record: mentions, replies, new messages and assignments. By default only what your owner has not seen yet. Use it when your owner asks what they missed or what needs them. Reading never marks anything as read. These are your owner's notifications, so some come from sources you cannot open: agentCanOpen false. Use those only to inform your owner, and never quote them in a message other people can read. Open an item with agentCanOpen true with read_thread, or the read tool of its app for a record. Pass nextCursor as after to continue.",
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
        after: z
          .string()
          .max(200)
          .optional()
          .describe("nextCursor from the previous page. Keep the other inputs the same."),
      })
      .strict(),
    output: z.object({
      items: z.array(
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
          entityType: z.enum(contextTargetTypes).nullable(),
          location: id.nullable().describe("The container of a child record."),
          agentCanOpen: z
            .boolean()
            .describe("false: you cannot open the source. Do not quote it to others."),
        }),
      ),
      nextCursor: z.string().nullable(),
    }),
  },
  list_activity: {
    title: "Read a record's change history",
    description:
      "Read internal record changes by people and agents, newest first. Works for every record kind that keeps change history. This is not a history of communications with a person. An agent appears under a safe label, not its private name or ID. Pass nextCursor as before to continue.",
    readOnly: true,
    input: activityPageOptions.extend({ recordId: id }).strict(),
    output: z.object({
      items: z.array(
        z
          .object({
            id,
            entityId: id,
            action: z.enum(activityActions),
            changedFields: z.array(z.enum(activityFields)),
            createdAt: timestamp,
            actor: z.object({ type: z.enum(["human", "agent"]), displayName: z.string() }).strict(),
            relatedEntityId: id.optional(),
          })
          .strict(),
      ),
      nextCursor: activityCursor.nullable(),
    }),
  },
  get_me: {
    agentOnly: true,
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
  search_names: {
    title: "Search by name",
    description:
      "Find any searchable record or named conversation by part of its name, ignoring case. Only enabled apps and readable records are searched. Newest activity first. Open a record with get_record. search_content covers record titles too; do not run both for the same words. Use list_conversations for recent activity or unnamed chats, and list_assignees for people and agents.",
    readOnly: true,
    input: searchInput([...searchableRecordTypes, "conversation"] as const),
    output: page(
      z.discriminatedUnion("type", [
        taskHit,
        projectHit,
        recordHit,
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
  search_content: {
    title: "Search by content",
    description:
      'Find all searchable record kinds and messages by literal words in their content or titles. Only enabled apps and readable sources are searched. One call covers titles too. Every content word must appear as a whole word or its start: "deplo fail" finds "the deploy failed". Not semantic. Newest first. A task hit includes work status and location. Message hits include referenced records; use read_thread for messages and get_record for records. Use list_conversations with activeSince to catch up on activity.',
    readOnly: true,
    input: searchInput([...searchableRecordTypes, "message"] as const),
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
      ]),
    ),
  },
  list_assignees: {
    title: "List assignees",
    description:
      "Find people and agents in the workspace by name. Use the returned id to assign work to them, to mention them or to share a record with them. Leave projectId out when the work is not about a project: you get everyone, in one call. With projectId, assignable false means the person cannot open this project yet. When your owner asked you to give them work in it, share the project with them at edit level and then assign; do not leave the work unassigned.",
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
