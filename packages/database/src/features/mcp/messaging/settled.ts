import { mcpTools, type McpInput, type McpOutput } from "@substrate/contracts/agent-tools/tools";
import type { MessageAuthorKind } from "@substrate/contracts/messaging/input";
import type { ActorType } from "@substrate/contracts/records";

import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { ValidationError } from "../../../errors";
import { setMessageSettled } from "../../messaging/messages/editing/message-settlement";
import { joinSettler, settlerSelection } from "../../messaging/messages/settler";
import { messagingMessages } from "../../messaging/schema";
import { iso } from "../formatting";
import { messagingBatch } from "./batch";
import { eq } from "drizzle-orm";

type Settler = {
  settledAt: Date | null;
  settlerId: string | null;
  settlerName: string | null;
  settlerType: ActorType | null;
  settlerKind: MessageAuthorKind;
};

/** The settled state of a row selected with `settlerSelection`: null while open. */
export function settledOf(
  row: Settler,
): Exclude<McpOutput<"update_threads">, { records: unknown }>["settled"] {
  const { settledAt, settlerId, settlerName, settlerType, settlerKind } = row;
  if (!settledAt || !settlerId || !settlerType) return null;
  return {
    at: iso(settledAt),
    by: { id: settlerId, name: settlerName ?? "", type: settlerType, kind: settlerKind },
  };
}

export function settleThreads(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  agent: { entityId: string; type: ActorType },
  input: McpInput<"update_threads">,
) {
  const { requestId: _requestId, updates, ...single } = input;
  const items = updates ?? [
    mcpTools.update_threads.input.shape.updates.unwrap().element.parse(single),
  ];
  const roots = new Set<string>();
  return messagingBatch(
    ctx,
    items,
    !!updates,
    async (tx, item) => {
      const result = await settleThread(tx, identity, agent, {
        ...item,
        settled: item.settled,
      });
      if (roots.has(result.messageId))
        throw new ValidationError(
          "Two messages name the same thread. Supply each thread only once. Nothing was changed.",
        );
      roots.add(result.messageId);
      return result;
    },
    (item) => item.messageId,
  );
}

export async function settleThread(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  agent: { entityId: string; type: ActorType },
  input: { messageId: string; settled: boolean },
): Promise<Exclude<McpOutput<"update_threads">, { records: unknown }>> {
  const { messageId, conversationId } = await setMessageSettled(ctx, identity, agent, {
    ...input,
    replies: "root",
  });
  const [root] = await joinSettler(
    ctx.db.select(settlerSelection(identity.userId)).from(messagingMessages).$dynamic(),
  ).where(eq(messagingMessages.id, messageId));
  return { messageId, conversationId, settled: root ? settledOf(root) : null };
}
