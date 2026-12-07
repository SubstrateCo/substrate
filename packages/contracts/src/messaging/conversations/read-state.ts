import { workspaceInput } from "../input";
import { z } from "zod";

/** Unread counts of every conversation, or only of the one named. */
export const unreadInput = workspaceInput.extend({ conversationId: z.uuid().optional() });

/** The unread counts of one conversation, as a sidebar shows them. */
export type UnreadRow = {
  conversationId: string;
  unreadCount: number;
  mentionCount: number;
  badgeCount: number;
};

export const conversationReadInput = workspaceInput.extend({
  conversationId: z.uuid(),
  messageId: z.uuid(),
  /** Reads this thread. Needed only to read a thread through its root. */
  threadId: z.uuid().optional(),
  /** Starts or renews (true) or ends (false) the reader's viewing lease. */
  viewing: z.boolean().optional(),
  /**
   * Repeats a read this pane already sent, to renew its lease. That read cleared the
   * notifications up to the message, so a renewal that does not move the position clears none.
   */
  renewal: z.boolean().optional(),
});

/** A thread, named by its root message. */
export const threadFollowingInput = workspaceInput.extend({
  conversationId: z.uuid(),
  threadId: z.uuid(),
});

/** Follows (true) or unfollows (false) a thread until the person changes it again. */
export const threadFollowInput = threadFollowingInput.extend({ following: z.boolean() });
