import { useLayoutEffect, useState, type ReactNode } from "react";

import {
  AgentWorkContext,
  useAgentWorkMood,
  useAgentWorkRenderer,
  useMessageWork,
} from "./agent-work-context";
import { createAgentWorkStore } from "./agent-work-store";
import { createPaneVisibility } from "./turn-visibility";
import type { WorkMood } from "@/lib/agent-work/status";

/** Narrows the agent work to the shown messages, with its own store for their slots. */
export function AgentWorkMessages({
  messageIds,
  threadId,
  children,
}: {
  messageIds: ReadonlySet<string>;
  threadId: string | null;
  children: ReactNode;
}) {
  const source = useAgentWorkRenderer();
  const [visibility] = useState(createPaneVisibility);
  const renderer = source?.forMessages(messageIds, threadId, visibility) ?? null;
  const [store] = useState(() => createAgentWorkStore(renderer));
  useLayoutEffect(() => store.set(renderer), [store, renderer]);
  return <AgentWorkContext.Provider value={store}>{children}</AgentWorkContext.Provider>;
}

/**
 * Each slot below reads its message's work, so a change to another message's work, or to the
 * agent status of agents this message does not show, does not render it again.
 */
export function AgentWorkSlot({ messageId, fromAgent }: { messageId: string; fromAgent: boolean }) {
  return useMessageWork(messageId).renderer?.work({ id: messageId, fromAgent });
}

export function AgentWorkStatus({ messageId }: { messageId: string }) {
  return useMessageWork(messageId).renderer?.status(messageId);
}

/**
 * Renders with the message's work mood. Reading it here, not in the message, keeps agent work
 * changes from re-rendering whole message rows.
 */
export function AgentWorkMood({
  messageId,
  children,
}: {
  messageId: string;
  children: (mood: WorkMood | null) => ReactNode;
}) {
  return children(useAgentWorkMood(messageId));
}

export function AgentWorkBadge({ messageId }: { messageId: string }) {
  return useMessageWork(messageId).renderer?.badge(messageId);
}

export function AgentWorkNotice({ threadId }: { threadId: string | null }) {
  return useAgentWorkRenderer()?.notice(threadId);
}
