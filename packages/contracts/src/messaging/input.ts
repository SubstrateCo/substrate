import { attachmentFileIds } from "../files/attachments.ts";
import { recordListFields, workspaceInput } from "../workspace.ts";
import { z } from "zod";

/** Input limits. The server validates them here, and the database service applies the same. */
export const messagingLimits = { recipients: 30, agents: 20, body: 20_000, emoji: 64 } as const;

const id = z.uuid();
const emails = z.array(z.email().max(320)).max(messagingLimits.recipients);
/** The kinds of conversation people start. */
export const conversationKind = z.enum(["dm", "agent_dm", "group", "channel"]);
export type StartableConversationKind = z.infer<typeof conversationKind>;
/**
 * Every stored conversation kind. A `discussion` is a record's own thread: the server opens it for
 * the record, and the record's readers read it.
 */
export const storedConversationKind = z.enum([...conversationKind.options, "discussion"]);
export type ConversationKind = z.infer<typeof storedConversationKind>;
export const messageAuthorKinds = ["owner", "member", "agent"] as const;
export type MessageAuthorKind = (typeof messageAuthorKinds)[number];
export const messageMoveDestinations = ["thread", "top_level", "new_thread", "channel"] as const;
export type MessageMoveDestination = (typeof messageMoveDestinations)[number];
export type ChannelMembership = "joined" | "left" | "none";

export const isDirectConversation = (kind: ConversationKind) =>
  kind === "dm" || kind === "agent_dm";

/** The Messages list, or only the named conversation, which may be a record discussion. */
export const conversationListInput = workspaceInput.extend({
  conversationId: id.optional(),
  state: recordListFields.archived.unwrap().optional(),
});
export const conversationTargetInput = workspaceInput.extend({ conversationId: id });
export const messageListInput = conversationTargetInput.extend({
  threadId: id.optional(),
  beforeMessageId: id.optional(),
  aroundMessageId: id.optional(),
  /** Only messages newer than this one. A full page means more may be missing before it. */
  afterMessageId: id.optional(),
  /** The next page after this message, oldest first. A short page reaches the newest message. */
  startAfterMessageId: id.optional(),
});
export const conversationInput = workspaceInput.extend({
  kind: conversationKind,
  name: z.string().trim().min(1).max(80).optional(),
  private: z.boolean().optional(),
  emails: emails.optional(),
  /** Agent definition IDs owned by the caller. */
  agentIds: z.array(id).max(messagingLimits.agents).optional(),
});
export const messageInput = conversationTargetInput
  .extend({
    threadId: id.optional(),
    body: z.string().trim().max(messagingLimits.body),
    attachmentFileIds: attachmentFileIds.optional(),
    replyToMessageId: id.optional(),
    requestId: z.uuid().optional(),
    /** Reject a staged send if the browser has since signed in to a different account. */
    expectedUserId: z.string().min(1).max(200).optional(),
  })
  .refine((input) => !!input.body || !!input.attachmentFileIds?.length, "Add text or a file.");
export const reactionInput = workspaceInput.extend({
  messageId: id,
  emoji: z.string().min(1).max(messagingLimits.emoji),
});
export const reactionListInput = workspaceInput.extend({
  messageId: id,
  emoji: z.string().min(1).max(messagingLimits.emoji).optional(),
  afterActorId: id.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(3),
});
export const profileInput = workspaceInput.extend({
  conversationId: id,
  actorId: id,
});
export const membersInput = workspaceInput.extend({
  conversationId: id,
  emails: emails.default([]),
});
export const threadPreviewInput = conversationTargetInput.extend({ threadId: id });
export const archiveChannelInput = conversationTargetInput.extend({ archived: z.boolean() });
export const addAgentInput = conversationTargetInput.extend({ agentId: id });
export const removeAgentInput = conversationTargetInput.extend({ actorId: id });
export const removeMemberInput = conversationTargetInput.extend({ actorId: id });
/** A container, such as a project, whose record discussions its agents join. */
export const discussionAgentsInput = workspaceInput.extend({ containerEntityId: id });
export const addDiscussionAgentInput = discussionAgentsInput.extend({ agentId: id });
export const removeDiscussionAgentInput = discussionAgentsInput.extend({ actorId: id });
export const messageTargetInput = workspaceInput.extend({ messageId: id });
/** A message's reactions and reply count, as a history page shows them. */
export const messageSummaryInput = messageTargetInput.extend({ conversationId: id });
export const editMessageInput = messageTargetInput.extend({
  body: z.string().trim().max(messagingLimits.body),
});
export const settleMessageInput = messageTargetInput.extend({ settled: z.boolean() });
/** Moves a message (with its replies) to an internal conversation or thread. */
export const moveThreadInput = messageTargetInput.extend({
  conversationId: id,
  threadId: id.optional(),
});
export const leaveInput = conversationTargetInput.extend({
  newOwnerUserId: z.string().min(1).max(200).optional(),
});
export const ownerInput = conversationTargetInput.extend({
  userId: z.string().min(1).max(200),
});

/** Unread counts of every conversation, or only of the one named. */
export const unreadInput = workspaceInput.extend({ conversationId: id.optional() });
export const conversationReadInput = conversationTargetInput.extend({
  messageId: id,
  /** Reads this thread. Needed only to read a thread through its root. */
  threadId: id.optional(),
  /** Starts or renews (true) or ends (false) the reader's viewing lease. */
  viewing: z.boolean().optional(),
  /**
   * Repeats a read this pane already sent, to renew its lease. That read cleared the
   * notifications up to the message, so a renewal that does not move the position clears none.
   */
  renewal: z.boolean().optional(),
});
/** A thread, named by its root message. */
export const threadFollowingInput = conversationTargetInput.extend({ threadId: id });
/** Follows (true) or unfollows (false) a thread until the person changes it again. */
export const threadFollowInput = threadFollowingInput.extend({ following: z.boolean() });
