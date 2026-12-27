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
  singleOrBatch,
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

const settledFilter = z
  .boolean()
  .optional()
  .describe("true: settled threads only. false: open threads only. Omit for both.");
const deletedFilter = z
  .boolean()
  .optional()
  .describe(
    "true: deleted messages only. false: non-deleted only. Omit for both. Deleted text stays hidden.",
  );

/** What reply returns. The place is always the posted message's own conversation and thread. */
const replyResult = z.object({
  delegation: z
    .array(
      z.object({
        actorId: id,
        status: z.enum(["queued", "held", "refused"]),
        remainingSteps: z.number().int().nonnegative().optional(),
      }),
    )
    .optional()
    .describe("Agent attention requested by this message. Queued does not mean started."),
  messageId: id,
  conversationId: id,
  threadId: id.nullable(),
  questionId: id.nullable().describe("The question request, when you set ask."),
  createdAt: timestamp,
  attachments: fileRefsOmittedByOlderServers,
});

const singleMessagingTools = {
  create_channel: {
    title: "Create channel",
    description:
      "Create an empty channel on request. First search type conversation, match name. Your owner owns and joins it. Public by default; private restricts reading to members. Add named workspace humans via memberActorIds from list_assignees. Mention @[channel:<conversationId>]. Only if asked, post with reply, to.conversationId and topLevel.",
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
      "Rename only a channel your owner owns (1–80 trimmed characters). Find its ID with list_conversations. Membership, privacy and sharing stay unchanged.",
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
      "List accessible conversations by latest activity. Find DMs/groups by participant, discussions by record. Use activeSince for new messages and thread replies. Archived channels require state archived or all; restore with archive_records, archived false.",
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
      "List the owner's private sidebar groups and conversations in order, excluding built-in sections. Use move_to_sidebar_section for membership and update_sidebar_section for group edits.",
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
      "Group conversations in the owner's private sidebar by case-insensitive section name (created if missing). null restores built-in placement. Use list_conversations IDs; owner membership required. Excludes record discussions.",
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
      "Edit the owner's private sidebar group by current name (case-insensitive). Set name and/or position (1 first), or delete true to dissolve it and restore built-in placement. Group conversations with move_to_sidebar_section.",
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
      'Read top-level messages in a conversation, most recent activity first. Filters combine with AND: since/until bound activity, settled selects the thread state, deleted selects the root message state. With since or until, results also include older messages whose threads got replies in the window, marked includedBecause "thread_activity". Long text is cut; read_thread returns a message and its replies in full.',
    readOnly: true,
    input: timed({
      conversationId: id,
      ...pageInput,
      settled: settledFilter,
      deleted: deletedFilter,
    }),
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
      "Read a root and replies oldest first, including record references. Use any message ID. since/until and deleted filter replies with AND before paging; the root is always returned for context, even outside the filters. Filtered replies are not the full thread. For a conversation-wide watch use read_conversation instead.",
    readOnly: true,
    input: timed({
      messageId: id,
      ...pageInput,
      limit: pageInput.limit.default(50).describe("Replies per page, 1 to 100."),
      deleted: deletedFilter,
    }),
    output: z.object({
      conversationId: id,
      root: message.extend({ settled }),
      replies: page(message),
      teammates: z
        .array(
          z.object({
            actorId: id,
            name: z.string(),
            hasHome: z
              .boolean()
              .describe("A home desktop is assigned; this does not mean it is online."),
          }),
        )
        .optional()
        .describe(
          "Your owner's enabled agents already participating here. Mention only for useful work or a result.",
        ),
    }),
  },
  move_messages: {
    targets: [
      { field: "messageIds[]", access: "message" },
      { field: "threadId", access: "message" },
      { field: "conversationId", access: "conversation" },
    ],
    title: "Move messages",
    description:
      'Move authorized messages or whole threads within this workspace, including any audience change. Use "top_level" and conversationId for a channel, DM or group; omit conversationId to stay in place. Use "thread" and its root threadId to move into an existing thread, or "new_thread" (earliest selected starts it). Selected roots take all their replies; select a reply alone to move just it. Ordinary threads can merge, but roots anchoring agent work or a fixed record discussion must stay roots: move them whole instead. Neither end may be shared with a partner. Moves keep IDs, authors, times, reactions and files, grant no membership and use the destination audience. Never repost as a substitute.',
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
            'The messages to move, all from the top level or all from one thread. Selecting a root also moves its replies. With to "channel", select roots only.',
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
            'The destination conversation from list_conversations. Optional for "top_level" and "new_thread"; for "thread" it must match the root’s conversation if supplied. Required for "channel" (whole-thread transfer). Internal workspace conversations only.',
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
    targets: [{ field: "messageId", access: "message" }],
    title: "Settle thread",
    description:
      "Settle only the thread your owner calls done or resolved (root or reply ID, not deleted). It folds for everyone, stays settled on replies and completes work records using it as main discussion, subject to edit/archive checks. settled false reopens only the thread. Posts nothing; report with reply.",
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
      "Answer watched requests and follow-ups once with to.conversationId and to.threadId (triggering root). Omit to and topLevel for ordinary answers, assignments and background reports. One owner question: set ask, then stop. New topic: set topLevel. Elsewhere use to.conversationId or to.recordId plus to.threadId (root) or topLevel. Fixed channel discussions require to.recordId alone; channel audience applies. Record posts need comment access. Separate discussions reach all record readers; cite the source thread as @[thread:<root id>]. Attach files on explicit request for this audience: all readers can open them.",
    readOnly: false,
    idempotent: true,
    input: z
      .object({
        requestId,
        body: z
          .string()
          .trim()
          .max(
            messagingLimits.body,
            `Nothing was posted. Send a summary of at most ${messagingLimits.body} characters with the results and limitations. Attach the full report only if authorized for this audience.`,
          )
          .describe(
            "Markdown. Use @[<type>:<id>] with exact tool IDs. For handoffs use @[agent:id] from read_thread.teammates (actorId), never plain @Name. Mention readers with @[person:id]. In owner DMs name others plainly. Link any readable message in this workspace with @[message:id], using its exact message ID, including standalone messages in DMs. Mentions grant no access.",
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
                "Instead of conversationId. New record note: set topLevel true. Existing discussion thread: set to.threadId. Fixed channel discussion: recordId alone, neither field.",
              ),
            threadId: id
              .optional()
              .describe(
                "The root message ID in the destination to reply under. Leave it out only with topLevel.",
              ),
          })
          .strict()
          .optional()
          .describe("Post here instead of the turn's own place."),
      })
      .strict(),
    output: replyResult,
  },
  edit_message: {
    targets: [{ field: "messageId", access: "message" }],
    title: "Edit your message",
    description:
      "Correct your own nondeleted post in place. Replace the full body using reply rules. Attachments stay; everyone sees the edit, only new mentions notify. Get the ID from reply, read_conversation or read_thread.",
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

function batchDescription(description: string, field: string, limit: number) {
  return `${description} Or supply ${field} (1–${limit} items) instead of the single-item fields. The batch is atomic. Results are in input order in results; top-level result fields describe the first item. Reuse requestId only for identical input.`;
}

export const messagingTools = {
  ...singleMessagingTools,
  create_channel: {
    ...singleMessagingTools.create_channel,
    input: singleMessagingTools.create_channel.input
      .partial()
      .extend({
        requestId,
        private: z.boolean().optional(),
        channels: z
          .array(singleMessagingTools.create_channel.input.omit({ requestId: true }))
          .min(1)
          .max(20)
          .optional(),
      })
      .superRefine(singleOrBatch(singleMessagingTools.create_channel.input, "channels")),
    output: singleMessagingTools.create_channel.output.extend({
      results: z.array(singleMessagingTools.create_channel.output).optional(),
    }),
    description: batchDescription(singleMessagingTools.create_channel.description, "channels", 20),
    shows: [
      { field: "conversationId", type: "channel" },
      { field: "results[].conversationId", type: "channel" },
    ],
  },
  update_channel: {
    ...singleMessagingTools.update_channel,
    input: singleMessagingTools.update_channel.input
      .partial()
      .extend({
        requestId,
        updates: z
          .array(singleMessagingTools.update_channel.input.omit({ requestId: true }))
          .min(1)
          .max(50)
          .optional(),
      })
      .superRefine(singleOrBatch(singleMessagingTools.update_channel.input, "updates")),
    output: singleMessagingTools.update_channel.output.extend({
      results: z.array(singleMessagingTools.update_channel.output).optional(),
    }),
    description: batchDescription(singleMessagingTools.update_channel.description, "updates", 50),
    targets: [
      ...singleMessagingTools.update_channel.targets,
      { field: "updates[].conversationId", access: "channel_owner" },
    ],
  },
  edit_message: {
    ...singleMessagingTools.edit_message,
    input: singleMessagingTools.edit_message.input
      .partial()
      .extend({
        requestId,
        updates: z
          .array(singleMessagingTools.edit_message.input.omit({ requestId: true }))
          .min(1)
          .max(50)
          .optional(),
      })
      .superRefine(singleOrBatch(singleMessagingTools.edit_message.input, "updates")),
    output: singleMessagingTools.edit_message.output.extend({
      results: z.array(singleMessagingTools.edit_message.output).optional(),
    }),
    description: batchDescription(singleMessagingTools.edit_message.description, "updates", 50),
    targets: [
      ...singleMessagingTools.edit_message.targets,
      { field: "updates[].messageId", access: "message" },
    ],
  },
  settle_thread: {
    ...singleMessagingTools.settle_thread,
    input: singleMessagingTools.settle_thread.input
      .partial()
      .extend({
        requestId,
        settled: z.boolean().optional(),
        threads: z
          .array(singleMessagingTools.settle_thread.input.omit({ requestId: true }))
          .min(1)
          .max(50)
          .optional(),
      })
      .superRefine(singleOrBatch(singleMessagingTools.settle_thread.input, "threads")),
    output: singleMessagingTools.settle_thread.output.extend({
      results: z.array(singleMessagingTools.settle_thread.output).optional(),
    }),
    description: batchDescription(singleMessagingTools.settle_thread.description, "threads", 50),
    targets: [
      ...singleMessagingTools.settle_thread.targets,
      { field: "threads[].messageId", access: "message" },
    ],
  },
  move_to_sidebar_section: {
    ...singleMessagingTools.move_to_sidebar_section,
    input: singleMessagingTools.move_to_sidebar_section.input
      .partial()
      .extend({
        requestId,
        moves: z
          .array(singleMessagingTools.move_to_sidebar_section.input.omit({ requestId: true }))
          .min(1)
          .max(50)
          .optional(),
      })
      .superRefine(singleOrBatch(singleMessagingTools.move_to_sidebar_section.input, "moves")),
    output: singleMessagingTools.move_to_sidebar_section.output.extend({
      results: z.array(singleMessagingTools.move_to_sidebar_section.output).optional(),
    }),
    description: `${batchDescription(singleMessagingTools.move_to_sidebar_section.description, "moves", 50)} At most 50 conversations in total; each conversation may appear in only one move.`,
    targets: [
      ...singleMessagingTools.move_to_sidebar_section.targets,
      { field: "moves[].conversationIds[]", access: "conversation" },
    ],
  },
  update_sidebar_section: {
    ...singleMessagingTools.update_sidebar_section,
    input: singleMessagingTools.update_sidebar_section.input
      .partial()
      .extend({
        requestId,
        delete: z.boolean().optional(),
        updates: z
          .array(singleMessagingTools.update_sidebar_section.input.omit({ requestId: true }))
          .min(1)
          .max(50)
          .optional(),
      })
      .superRefine(singleOrBatch(singleMessagingTools.update_sidebar_section.input, "updates")),
    output: singleMessagingTools.update_sidebar_section.output.extend({
      results: z.array(singleMessagingTools.update_sidebar_section.output).optional(),
    }),
    description: batchDescription(
      singleMessagingTools.update_sidebar_section.description,
      "updates",
      50,
    ),
  },
} as const;
