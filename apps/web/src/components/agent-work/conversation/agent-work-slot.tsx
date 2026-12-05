import { useContext, type ReactNode } from "react";

import { AgentWorkContext, useAgentWorkMood } from "./agent-work-context";
import type { WorkMood } from "@/lib/agent-work/status";

export function AgentWorkMessages({
  messageIds,
  threadId,
  children,
}: {
  messageIds: ReadonlySet<string>;
  threadId: string | null;
  children: ReactNode;
}) {
  const render = useContext(AgentWorkContext);
  return (
    <AgentWorkContext.Provider value={render?.forMessages(messageIds, threadId) ?? null}>
      {children}
    </AgentWorkContext.Provider>
  );
}

export function AgentWorkSlot({ messageId, fromAgent }: { messageId: string; fromAgent: boolean }) {
  const render = useContext(AgentWorkContext);
  return render?.work({ id: messageId, fromAgent });
}

export function AgentWorkStatus({ messageId }: { messageId: string }) {
  const render = useContext(AgentWorkContext);
  return render?.status(messageId);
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
  const render = useContext(AgentWorkContext);
  return render?.badge(messageId);
}

export function AgentWorkNotice({ threadId }: { threadId: string | null }) {
  const render = useContext(AgentWorkContext);
  return render?.notice(threadId);
}
