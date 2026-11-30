import { agentAsk } from "../../agent-work/requests.ts";
import { MAX_ATTACHMENTS, fileSource } from "../../files/attachments.ts";
import { storedConversationKind } from "../../messaging/input.ts";
import { attachmentTypes, discussionTypes } from "../../records/registry.ts";
import { fileRefsOmittedByOlderServers } from "./files.ts";
import { messageRecord } from "./links.ts";
import { author, excerpt, id, page, pageInput, requestId, timed, timestamp } from "./shared.ts";
import { z } from "zod";

const records = z
  .array(messageRecord)
  .describe(
    "Tasks, projects, contacts and other records this message references that you can read.",
  );
const message = z.object({
  id,
  author,
  body: z.string(),
  createdAt: timestamp,
  records,
  attachments: fileRefsOmittedByOlderServers,
});

/** What reply returns. The place is always the posted message's own conversation and thread. */
export const replyResult = z.object({
  messageId: id,
  conversationId: id,
  threadId: id.nullable(),
  questionId: id.nullable().describe("The question request, when you set ask."),
  createdAt: timestamp,
  attachments: fileRefsOmittedByOlderServers,
});

export const messagingTools = {
  list_conversations: {
    title: "List conversations",
    description:
      "List channels, group chats, DMs and record discussions you can access, most recently active first. DMs and group chats are named after their other participants; a discussion is named after its record. activeSince returns only conversations with new messages or thread replies since that time. Use this, not search_names or search_content, to catch up on recent activity or to find a DM by person.",
    readOnly: true,
    input: z
      .object({
        ...pageInput,
        kind: storedConversationKind.optional(),
        activeSince: timestamp
          .optional()
          .describe("Return only conversations with activity at or after this time (ISO 8601)."),
      })
      .strict(),
    output: page(
      z.object({
        id,
        kind: storedConversationKind,
        name: z.string(),
        lastActivityAt: timestamp.nullable(),
      }),
    ),
  },
  read_conversation: {
    title: "Read conversation",
    description:
      'Read top-level messages in a conversation, most recent activity first. Each message shows its reply count. With since or until, the results also include older messages whose threads got replies in the window, marked includedBecause "thread_activity". Each message lists the records it references; open one with the read tool of its app. Long text is cut; use read_thread to read a message and its replies in full.',
    readOnly: true,
    input: timed({ conversationId: id, ...pageInput }),
    output: page(
      z.object({
        id,
        author,
        ...excerpt,
        createdAt: timestamp,
        replyCount: z.number().int(),
        lastReplyAt: timestamp.nullable(),
        includedBecause: z.enum(["posted", "thread_activity"]),
        records,
        attachments: fileRefsOmittedByOlderServers,
      }),
    ),
  },
  read_thread: {
    title: "Read thread",
    description:
      "Read a workspace message with its whole thread: the root message and its replies, oldest first. messageId can be the root or any reply. Use this to open any workspace message ID returned by another tool. Each message lists the records it references. It opens workspace messages only, not mail.",
    readOnly: true,
    input: z
      .object({
        messageId: id,
        ...pageInput,
        limit: pageInput.limit.default(50).describe("Replies per page, 1 to 100."),
      })
      .strict(),
    output: z.object({ conversationId: id, root: message, replies: page(message) }),
  },
  get_record_discussion: {
    targets: [{ field: "recordId", access: "view", type: discussionTypes }],
    title: "Get record discussion",
    description:
      "Open the shared discussion of a record, such as a task, contact, deal or table row, creating it if needed. Everyone who can open the record reads it; posting needs comment access. Read it with read_conversation and post with reply. This tool does not post a message or wake an agent.",
    readOnly: false,
    idempotent: true,
    input: z.object({ requestId, recordId: id }).strict(),
    output: z.object({ conversationId: id }),
  },
  move_messages: {
    agentOnly: true,
    approval: "owner",
    targets: [
      { field: "messageIds[]", access: "message" },
      { field: "threadId", access: "message" },
    ],
    title: "Move messages",
    description:
      'Move messages inside one conversation: into an existing thread (to "thread" with threadId), out of a thread to the top level (to "top_level"), or into a new thread that starts at the earliest message (to "new_thread"). Messages keep their author, time, reactions and files. Get message IDs from read_conversation and read_thread. All messages must be in the same place: the top level or one thread. A message that has replies cannot move into a thread; move its replies first. Messages never move to another conversation. Your owner approves each move before it runs.',
    readOnly: false,
    idempotent: true,
    input: z
      .object({
        requestId,
        messageIds: z
          .array(id)
          .min(1)
          .max(100)
          .describe("The messages to move, all from the top level or all from one thread."),
        to: z.enum(["thread", "top_level", "new_thread"]),
        threadId: id
          .optional()
          .describe(
            'The root message ID of the thread to move into. Required when to is "thread"; leave it out otherwise.',
          ),
      })
      .strict(),
    output: z.object({
      conversationId: id,
      threadId: id
        .nullable()
        .describe(
          "The root message ID of the thread the messages are in now; null at the top level.",
        ),
      messageIds: z.array(id),
    }),
  },
  reply: {
    targets: [
      { field: "attachments[].messageId", access: "message" },
      { field: "attachments[].recordId", access: "view", type: attachmentTypes },
    ],
    agentOnly: true,
    publishes: [
      { kind: "message", id: "messageId", conversationId: "conversationId", threadId: "threadId" },
      { kind: "request", id: "questionId", requestKind: "question" },
    ],
    title: "Reply",
    description:
      "Publish your result to your owner. By default it posts where the turn's work came from: top level in a direct message conversation, or in the turn's thread. Include uploaded files or readable attachments in attachments only when your owner asks to share them with this audience; all readers of the destination can open them. Files are interactive-turn only. Set ask to ask your owner one question; end your turn after asking. Set to to post in another conversation you can access.",
    readOnly: false,
    idempotent: true,
    input: z
      .object({
        requestId,
        body: z
          .string()
          .trim()
          .max(20000)
          .describe(
            "Markdown. Mention any linkable record as @[<type>:<id>] using its exact record type and ID from tools. Mention a person as @[person:id]. Name a message by its conversation and author: a message without replies is not a thread and cannot be mentioned. A mention grants no access.",
          ),
        attachments: z
          .array(fileSource)
          .max(MAX_ATTACHMENTS)
          .optional()
          .describe(
            "File locators from attachment results or upload_file. Text may be empty when attaching files.",
          ),
        ask: agentAsk.optional().describe("One question for your owner, shown under the reply."),
        to: z
          .object({
            conversationId: id,
            threadId: id.optional().describe("The root message ID of the thread to reply in."),
          })
          .strict()
          .optional()
          .describe("Interactive turns only. Post here instead of the turn's own place."),
      })
      .strict(),
    output: replyResult,
  },
} as const;
