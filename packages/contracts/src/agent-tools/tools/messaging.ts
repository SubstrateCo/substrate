import { agentAsk } from "../../agent-work/requests/requests.ts";
import { MAX_ATTACHMENTS, fileSource } from "../../files/attachments.ts";
import {
  conversationInput,
  conversationListInput,
  messagingLimits,
  messageMoveDestinations,
  storedConversationKind,
} from "../../messaging/input.ts";
import { sidebarSectionLimits } from "../../messaging/sidebar/sidebar.ts";
import { attachmentTypes, discussionTypes } from "../../records/registry.ts";
import { fileRefsOmittedByOlderServers } from "./files.ts";
import { messageRecord } from "./links.ts";
import {
  actor,
  author,
  excerpt,
  id,
  page,
  pageInput,
  requestId,
  timed,
  timestamp,
} from "./shared.ts";
import { z } from "zod";

const sidebarSectionRef = z.object({ id, name: z.string() });

export const channelRecordDetail = z.object({
  conversationId: id,
  private: z.boolean(),
  ownerUserId: z.string(),
});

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
/**
 * A settled thread: its discussion is finished, and it folds into one row for everyone. Servers
 * from before settling omit it, so a missing value reads as open.
 */
const settled = z
  .object({ at: timestamp, by: author })
  .nullable()
  .default(null)
  .describe("Set when the thread is settled. null while it is open.");

/** What reply returns. The place is always the posted message's own conversation and thread. */
const replyResult = z.object({
  messageId: id,
  conversationId: id,
  threadId: id.nullable(),
  questionId: id.nullable().describe("The question request, when you set ask."),
  createdAt: timestamp,
  attachments: fileRefsOmittedByOlderServers,
});

export const messagingTools = {
  create_channel: {
    agentOnly: true,
    liveTurnOnly: true,
    title: "Create channel",
    description:
      "Create a channel for your owner, who becomes its owner and first member. Use it when your owner asks for a new channel; their request is the approval. Look for an existing channel with the same purpose first: search with match name and type conversation. A public channel (the default) is open to everyone in the workspace; set private true for a channel that only its members read. Put the people your owner names in memberActorIds, with actor IDs from list_assignees: they join at once. Only people of this workspace join, never agents. The channel starts empty. Post its first message with reply, to.conversationId and topLevel only when your owner asks for one. Mention the result as @[channel:<conversationId>] in your reply. Interactive turns only.",
    readOnly: false,
    idempotent: true,
    input: z.strictObject({
      requestId,
      name: conversationInput.shape.name.unwrap(),
      private: z
        .boolean()
        .default(false)
        .describe("true: only members read it. false (default): the whole workspace can."),
      memberActorIds: z
        .array(id)
        .max(messagingLimits.recipients)
        .optional()
        .describe("People to add, by actor ID from list_assignees. Your owner joins without it."),
    }),
    output: z.object({
      conversationId: id,
      name: z.string(),
      private: z.boolean(),
      members: z.array(actor).describe("The people in the channel, with your owner."),
    }),
  },
  update_channel: {
    targets: [{ field: "conversationId", access: "channel_owner" }],
    title: "Update channel name",
    description:
      "Rename a channel your owner owns. Find its conversationId with list_conversations. The name is trimmed and must be 1 to 80 characters. Runs immediately without a separate approval. Does not change membership, privacy or sharing, and cannot rename DMs, groups or record discussions.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: z.strictObject({
      requestId,
      conversationId: id,
      name: conversationInput.shape.name.unwrap(),
    }),
    output: z.object({ conversationId: id, name: z.string() }),
  },
  list_conversations: {
    title: "List conversations",
    description:
      "List channels, group chats, DMs and record discussions you can access, most recently active first. Archived channels are excluded by default. Use state archived to find channels to restore with archive_record, archived false; state all includes both. DMs and group chats are named after their other participants; a discussion is named after its record. activeSince returns only conversations with new messages or thread replies since that time. Use this, not search, to catch up on recent activity or to find a DM by person.",
    readOnly: true,
    input: z
      .object({
        ...pageInput,
        kind: storedConversationKind.optional(),
        state: conversationListInput.shape.state,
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
        archived: z.boolean(),
        lastActivityAt: timestamp.nullable(),
        // Servers from before sidebar groups omit it.
        sidebarSection: sidebarSectionRef
          .nullable()
          .default(null)
          .describe(
            "Your owner's sidebar group that holds it. null when it is in a built-in section.",
          ),
      }),
    ),
  },
  list_sidebar_sections: {
    title: "List sidebar groups",
    description:
      "List your owner's own sidebar groups (sections) in Messages, in sidebar order, with the conversations in each. Only your owner sees these groups. Conversations outside a group stay in the built-in Channels, Partner channels and Direct messages sections and are not listed here. To group conversations, use move_to_sidebar_section; to rename, reorder or delete a group, use update_sidebar_section.",
    readOnly: true,
    input: z.strictObject({}),
    output: z.object({
      sections: z.array(
        sidebarSectionRef.extend({
          conversations: z.array(z.object({ id, kind: storedConversationKind, name: z.string() })),
        }),
      ),
    }),
  },
  move_to_sidebar_section: {
    targets: [{ field: "conversationIds[]", access: "conversation" }],
    title: "Move to sidebar group",
    description:
      "Put conversations into one of your owner's sidebar groups (sections) in Messages, by group name. A name that matches no group, ignoring case, creates that group. Set section to null to take the conversations out of their group, back to the built-in sections. Only your owner sees groups: this does not change the conversations, their members or what anyone else sees. Your owner must be a member of each conversation, and record discussions cannot be grouped. Find conversation IDs with list_conversations. Runs immediately without a separate approval.",
    readOnly: false,
    idempotent: true,
    input: z.strictObject({
      requestId,
      conversationIds: z
        .array(id)
        .min(1)
        .max(50)
        .describe("The conversations to move, from list_conversations."),
      section: z
        .string()
        .trim()
        .min(1)
        .max(sidebarSectionLimits.name)
        .nullable()
        .describe(
          "The group's name, such as Clients. A new name creates the group. null removes the conversations from their group.",
        ),
    }),
    output: z.object({
      section: sidebarSectionRef
        .extend({ created: z.boolean().describe("true when this call created the group.") })
        .nullable(),
      conversationIds: z.array(id),
    }),
  },
  update_sidebar_section: {
    title: "Update sidebar group",
    description:
      "Rename, reorder or delete one of your owner's sidebar groups (sections) in Messages, named by its current name, ignoring case. Set name to rename it, position to move it (1 is the top group), or both in one call. Set delete true to delete the group: its conversations go back to the built-in sections, and nothing else changes. Only your owner sees groups. To put conversations into a group, use move_to_sidebar_section. Runs immediately without a separate approval.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: z.strictObject({
      requestId,
      section: z
        .string()
        .trim()
        .min(1)
        .max(sidebarSectionLimits.name)
        .describe("The group's current name, as list_sidebar_sections shows it."),
      name: z
        .string()
        .trim()
        .min(1)
        .max(sidebarSectionLimits.name)
        .optional()
        .describe("A new name for the group."),
      position: z
        .number()
        .int()
        .min(1)
        .max(sidebarSectionLimits.sections)
        .optional()
        .describe(
          "Where the group goes: 1 is the top. A number past the last group moves it last.",
        ),
      delete: z
        .boolean()
        .default(false)
        .describe("true deletes the group. Leave name and position out."),
    }),
    output: z.object({
      deleted: z.boolean(),
      sections: z
        .array(sidebarSectionRef)
        .describe("Every group of your owner after the change, in sidebar order."),
    }),
  },
  read_conversation: {
    title: "Read conversation",
    description:
      'Read top-level messages in a conversation, most recent activity first, each with its reply count and the records it references. With since or until, the results also include older messages whose threads got replies in the window, marked includedBecause "thread_activity". Long text is cut; read_thread returns a message and its replies in full.',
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
        settled,
        records,
        attachments: fileRefsOmittedByOlderServers,
      }),
    ),
  },
  read_thread: {
    title: "Read thread",
    description:
      "Read a workspace message with its whole thread: the root message and its replies, oldest first. messageId can be the root or any reply. Use it to open any workspace message ID that another tool returned. Each message lists the records it references.",
    readOnly: true,
    input: z
      .object({
        messageId: id,
        ...pageInput,
        limit: pageInput.limit.default(50).describe("Replies per page, 1 to 100."),
      })
      .strict(),
    output: z.object({
      conversationId: id,
      root: message.extend({ settled }),
      replies: page(message),
    }),
  },
  move_messages: {
    agentOnly: true,
    approval: "owner",
    targets: [
      { field: "messageIds[]", access: "message" },
      { field: "threadId", access: "message" },
      { field: "conversationId", access: "conversation" },
    ],
    title: "Move messages",
    description:
      'Move messages inside one conversation: into an existing thread (to "thread" with threadId), out of a thread to the top level (to "top_level"), or into a new thread that starts at the earliest message (to "new_thread"). To move whole threads to another channel, use to "channel" with conversationId from list_conversations: each top-level message moves with all its replies to the top level of that channel. Both channels must be in this workspace and not shared with another organization. Messages keep their author, time, reactions and files. Get message IDs from read_conversation and read_thread. All messages must be in the same place: the top level or one thread. A message that has replies cannot move into a thread; move its replies first. Your owner approves each move before it runs.',
    readOnly: false,
    idempotent: true,
    input: z
      .object({
        requestId,
        messageIds: z
          .array(id)
          .min(1)
          .max(100)
          .describe(
            'The messages to move, all from the top level or all from one thread. With to "channel", only top-level messages: their replies move with them.',
          ),
        to: z.enum(messageMoveDestinations),
        threadId: id
          .optional()
          .describe(
            'The root message ID of the thread to move into. Required when to is "thread"; leave it out otherwise.',
          ),
        conversationId: id
          .optional()
          .describe(
            'The channel to move the threads to, from list_conversations. Required when to is "channel"; leave it out otherwise.',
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
  settle_thread: {
    agentOnly: true,
    targets: [{ field: "messageId", access: "message" }],
    title: "Settle thread",
    description:
      "Mark a thread as settled when its discussion is finished, or reopen it with settled false. messageId can be the root or any reply; the tool settles the root. A settled thread folds into one row in its conversation for everyone, and later replies keep it settled. Settling also completes work records that use this thread as their main discussion, with their normal edit and archive checks. Reopening the thread does not reopen those records. Use it when your owner says a thread or question is done, resolved, handled or closed out. Settle only what your owner points to. It posts nothing, so tell your owner with reply. Runs immediately without a separate approval. A deleted message cannot be settled.",
    readOnly: false,
    idempotent: true,
    input: z
      .object({
        requestId,
        messageId: id.describe(
          "Any message in the thread: the root or a reply, from read_conversation or read_thread.",
        ),
        settled: z.boolean().default(true).describe("Set false to reopen a settled thread."),
      })
      .strict(),
    output: z.object({
      messageId: id.describe("The root message of the thread."),
      conversationId: id,
      settled,
    }),
  },
  reply: {
    targets: [
      { field: "attachments[].messageId", access: "message" },
      { field: "attachments[].recordId", access: "view", type: [...attachmentTypes, "file"] },
      { field: "to.recordId", access: "view", type: discussionTypes },
    ],
    agentOnly: true,
    publishes: [
      {
        kind: "message",
        id: "messageId",
        conversationId: "conversationId",
        threadId: "threadId",
        body: "body",
      },
      { kind: "request", id: "questionId", requestKind: "question" },
    ],
    title: "Reply",
    description:
      "Publish your result to your owner. Without a target it replies in the turn's thread; in a DM, in the thread of your owner's latest message. Keep answers to your owner, answers to questions and follow-ups on existing work there. Set topLevel to post a new top-level message instead, for new work that stands on its own, such as an announcement your owner asks you to post or a new topic. A background turn without a thread, such as a routine run, already posts at the top level. Set ask to ask your owner one question, then end your turn. To post elsewhere, set to.conversationId or to.recordId, and to.threadId to reply under a root message there or topLevel for a new top-level message. Exception: when a record's main discussion is a fixed channel thread, use to.recordId alone; the server selects that thread, and channel access and audience still apply. A record's separate discussion is shared with everyone who can open the record. Posting through to.recordId needs comment access on the record. When posting in a separate discussion from a channel thread, mention that thread with @[thread:<root id>] so readers can open the context. Put files in attachments only when your owner asks to share them with this audience: all readers of the destination can open them, and only in an interactive turn.",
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
            "Markdown. Mention any linkable record as @[<type>:<id>] using its exact record type and ID from tools. Mention a person as @[person:id] only where that person can read the conversation: in your direct messages with your owner, write other people's names as plain text. Name a message by its conversation and author: a message without replies is not a thread and cannot be mentioned. A mention grants no access.",
          ),
        attachments: z
          .array(fileSource)
          .max(MAX_ATTACHMENTS)
          .optional()
          .describe(
            "File locators from attachment results or upload_file. Text may be empty when attaching files.",
          ),
        ask: agentAsk.optional().describe("One question for your owner, shown under the reply."),
        topLevel: z
          .boolean()
          .optional()
          .describe(
            "True posts a new top-level message, in to's conversation or in the turn's own conversation, instead of a thread reply. Use it for new work that stands on its own. A top-level message reaches every reader of the conversation; a thread reply notifies only the thread.",
          ),
        to: z
          .object({
            conversationId: id
              .optional()
              .describe("A conversation you can access. Set this or recordId."),
            recordId: id
              .optional()
              .describe(
                "A record whose main discussion gets the post. Set this or conversationId. If its main discussion is a fixed channel thread, use recordId alone: the server selects that thread. Do not set topLevel or a different threadId.",
              ),
            threadId: id
              .optional()
              .describe(
                "The root message ID in the destination to reply under. Leave it out only with topLevel.",
              ),
          })
          .strict()
          .optional()
          .describe("Interactive turns only. Post here instead of the turn's own place."),
      })
      .strict(),
    output: replyResult,
  },
  edit_message: {
    agentOnly: true,
    targets: [{ field: "messageId", access: "message" }],
    title: "Edit your message",
    description:
      "Replace the text of a message you posted with reply, for example to fix a mistake or add a missed detail, instead of posting a correction. You can edit only your own messages, not your owner's or anyone else's, and not a deleted message. The new body replaces the whole text, with the same rules as reply's body; attachments stay. Everyone in the conversation sees the new text marked as edited. Only people newly mentioned are notified, and nobody is notified about the edit itself. Get the message ID from reply's result, read_conversation or read_thread. Runs immediately without a separate approval.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: z
      .object({
        requestId,
        messageId: id.describe("A message you posted."),
        body: z
          .string()
          .trim()
          .max(20000)
          .describe(
            "The complete new text, in Markdown, with the same mention rules as reply. Empty only when the message has attachments.",
          ),
      })
      .strict(),
    output: z.object({
      messageId: id,
      conversationId: id,
      threadId: id.nullable(),
      editedAt: timestamp
        .nullable()
        .describe("When the text last changed. null when the message was never edited."),
    }),
  },
} as const;
