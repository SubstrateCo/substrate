import { unseenThreadMessage } from "@substrate/client-storage/agent-work";
import type { AgentSourceMessage } from "@substrate/contracts/agent-work";

import type { RuntimeContext } from "./context.ts";

export async function threadHistory(
  { server, organizationId }: RuntimeContext,
  conversationId: string,
  threadId: string,
  claimed: AgentSourceMessage[],
  claimedAt: string,
  cursor: string | null,
) {
  // Never include a follow-up waiting for steering as startup context.
  const anchor = claimed
    .filter((message) => message.threadId === threadId)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id.localeCompare(a.id))
    .at(0);
  if (!anchor && claimed.length) return [];
  const page = (before?: string) =>
    server.threadMessages(organizationId, conversationId, threadId, before);
  const unseen = unseenThreadMessage(cursor);
  const history = await page(anchor?.id);
  // The source endpoint accepts 100 IDs. Reserve one for the thread root.
  if (history.length === 50 && unseen(history[0]!)) {
    const older = await page(history[0]!.id);
    history.unshift(...older.slice(-49));
  }
  const fresh = history
    .filter((message) => anchor || Date.parse(message.createdAt) < Date.parse(claimedAt))
    .filter(unseen)
    .map((message) => message.id);
  if (cursor === null) fresh.unshift(threadId);
  return fresh;
}
