import type { ProposalAction } from "@substrate/contracts/agent-work";
import { replyConversation } from "@substrate/contracts/agent-work/presentation/actions";

import type { QueryKey } from "@tanstack/react-query";

import { agentWorkKeys } from "./keys";
import { messagingKeys } from "@/features/messaging/keys";
import { queryKeys, type QueryScope } from "@/queries/keys";

export type AgentWorkEffect =
  | { kind: "agent-work" }
  | { kind: "approved"; action: ProposalAction | null };

/**
 * What an answer, approval or work command changes. Every command changes this owner's agent work
 * in this workspace. An approval also runs its action: a reply changes its conversation's
 * messages, and any other action changes records and their context.
 */
export function agentWorkInvalidations(scope: QueryScope, effect: AgentWorkEffect): QueryKey[] {
  const keys: QueryKey[] = [agentWorkKeys.all(scope)];
  if (effect.kind !== "approved") return keys;
  const { action } = effect;
  const messaging = messagingKeys.all(scope);
  if (!action || action.tool === "reply") {
    const conversationId = action ? replyConversation(action) : undefined;
    keys.push(
      ...(conversationId
        ? [
            [...messaging, "messages", conversationId],
            [...messaging, "conversations"],
            messagingKeys.unread(scope),
          ]
        : [messaging]),
      messagingKeys.searchAll(scope),
    );
  }
  if (!action || action.tool !== "reply")
    keys.push(
      ...["tasks", "crm", "contacts", "interactions"].map((domain) =>
        queryKeys.domain(scope, domain),
      ),
      [...messaging, "context"],
      messagingKeys.searchAll(scope),
    );
  return keys;
}
