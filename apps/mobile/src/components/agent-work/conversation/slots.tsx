import type { WorkMood } from "@substrate/contracts/agent-work/presentation/status";

import { useContext } from "react";

import { useMessageWork, useWorkRenderer, VisibleMessagesContext } from "./context";

/**
 * The agent work under one message: approval backlinks, queued receipts, turns and their pending
 * replies, other people's agents at work, and request cards. Render it right after the message
 * row, full width; it insets itself to the message body. Each slot reads only its own message's
 * work, so a change elsewhere does not render it again.
 */
export function MessageAgentWork({
  messageId,
  fromAgent,
}: {
  messageId: string;
  fromAgent: boolean;
}) {
  return useMessageWork(messageId).renderer?.work({ id: messageId, fromAgent }) ?? null;
}

/** The status of turns anchored to this message: "Working · 12s" with Stop, or "Worked for …". */
export function MessageAgentStatus({ messageId }: { messageId: string }) {
  return useMessageWork(messageId).renderer?.status(messageId) ?? null;
}

/** The work dot for an agent's reply avatar. Place it inside the avatar's `relative` box. */
export function MessageAgentBadge({ messageId }: { messageId: string }) {
  return useMessageWork(messageId).renderer?.badge(messageId) ?? null;
}

/** The mood of the agent that wrote this reply while its turn still works, or null. */
export function useMessageAgentMood(messageId: string): WorkMood | null {
  return useMessageWork(messageId).mood;
}

/** The pane's agent notice, above the composer. It re-renders as messages scroll into view. */
export function ConversationAgentNotice() {
  const visible = useContext(VisibleMessagesContext);
  return useWorkRenderer()?.notice(visible) ?? null;
}
