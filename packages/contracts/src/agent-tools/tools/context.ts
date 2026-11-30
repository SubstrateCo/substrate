import {
  recordActivityActions,
  recordActivityCursor,
  recordActivityFields,
  recordActivityOptions,
} from "../../activity/record-activity.ts";
import { conversationKind } from "../../messaging/input.ts";
import { taskPriorityValues, taskStatusValues } from "../../tasks/status.ts";
import { messageRecord } from "./links.ts";
import { actor, author, excerpt, id, page, timestamp } from "./shared.ts";
import { z } from "zod";

const searchInput = <T extends readonly [string, ...string[]]>(types: T) =>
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

const notificationKind = z.enum(["mention", "reply", "message", "assignment"]);

export const contextTools = {
  list_notifications: {
    agentOnly: true,
    title: "List your owner's notifications",
    description:
      "Read your owner's notifications, newest first, one item per thread or task: mentions, replies, new messages and task assignments. By default only what your owner has not seen yet. Use it when your owner asks what they missed or what needs them. Reading never marks anything as read. These are your owner's notifications, so some come from conversations you cannot open: agentCanOpen false. Use those only to inform your owner, and never quote them in a message other people can read. Open an item with agentCanOpen true with read_thread, or the read tool of its app for a task or project. Pass nextCursor as after to continue.",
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
          count: z.number().int().describe("Events in this thread or task."),
          unreadCount: z.number().int(),
          actorName: z.string().nullable().describe("Who acted, for the newest event."),
          excerpt: z.string().nullable().describe("The newest message, shortened."),
          source: z.object({
            kind: z.string().describe("project, or the conversation kind."),
            name: z.string(),
            private: z.boolean().optional(),
          }),
          conversationId: id.nullable(),
          messageId: id.nullable(),
          threadId: id.nullable().describe("Root message of a thread reply."),
          entityId: id.nullable().describe("The task or project of a work notification."),
          projectId: id.nullable().describe("The project of that task or project."),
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
      "Read who created, changed, linked, shared or archived a contact or another record that keeps a change history, newest first. These are internal changes by people and agents, not customer-contact history: for calls, meetings, emails and notes with a contact use list_interactions. An agent appears under a safe label, not its private name or ID. Pass nextCursor as before to continue.",
    readOnly: true,
    input: recordActivityOptions.extend({ entityId: id }).strict(),
    output: z.object({
      items: z.array(
        z
          .object({
            id,
            entityId: id,
            action: z.enum(recordActivityActions),
            changedFields: z.array(z.enum(recordActivityFields)),
            createdAt: timestamp,
            actor: z.object({ type: z.enum(["human", "agent"]), displayName: z.string() }).strict(),
            relatedEntityId: id.optional(),
          })
          .strict(),
      ),
      nextCursor: recordActivityCursor.nullable(),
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
      'Find a channel, project or task by part of its name, ignoring case: "launch" finds "Q3 Launch plan". Newest activity first. Use it to find a channel, or a record whose name you know. search_content also matches task and project titles, so do not run both searches for the same words. Use list_conversations with activeSince to catch up on recent activity. This does not find people. DMs and group chats often have no name: use list_conversations to find them by person.',
    readOnly: true,
    input: searchInput(["task", "project", "conversation"] as const),
    output: page(
      z.discriminatedUnion("type", [
        taskHit,
        projectHit,
        z.object({
          type: z.literal("conversation"),
          id,
          title: z.string(),
          kind: conversationKind,
          lastActivityAt: timestamp,
        }),
      ]),
    ),
  },
  search_content: {
    title: "Search by content",
    description:
      'Find tasks, projects and messages by words in their text: task and project titles and descriptions, and message bodies. One call covers titles too, so it is the only search you need for a task. A task hit shows its status, priority, due date and project, so you often need no further read. Every word must appear, as a whole word or the start of one: "deplo fail" finds "the deploy failed". Not semantic: use words that literally appear in the text, not a description of it. Newest first. Each message lists the records it references; use read_thread to read it in full, and the read tool of its app to open a record. Use list_conversations with activeSince, not this tool, to catch up on recent activity.',
    readOnly: true,
    input: searchInput(["task", "project", "message"] as const),
    output: page(
      z.discriminatedUnion("type", [
        taskHit,
        projectHit,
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
