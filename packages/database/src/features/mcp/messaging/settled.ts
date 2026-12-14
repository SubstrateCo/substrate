import type { McpOutput } from "@substrate/contracts/agent-tools/tools";
import type { MessageAuthorKind } from "@substrate/contracts/messaging/input";
import type { ActorType } from "@substrate/contracts/records";

import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { setMessageSettled } from "../../messaging/messages/editing/message-settlement";
import { joinSettler, settlerSelection } from "../../messaging/messages/settler";
import { messagingMessages } from "../../messaging/schema";
import { iso } from "../formatting";
import { eq } from "drizzle-orm";

type Settler = {
  settledAt: Date | null;
  settlerId: string | null;
  settlerName: string | null;
  settlerType: ActorType | null;
  settlerKind: MessageAuthorKind;
};

/** The settled state of a row selected with `settlerSelection`: null while open. */
export function settledOf(row: Settler): McpOutput<"settle_thread">["settled"] {
  const { settledAt, settlerId, settlerName, settlerType, settlerKind } = row;
  if (!settledAt || !settlerId || !settlerType) return null;
  return {
    at: iso(settledAt),
    by: { id: settlerId, name: settlerName ?? "", type: settlerType, kind: settlerKind },
  };
}

export async function settleThread(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  agent: { entityId: string; type: ActorType },
  input: { messageId: string; settled: boolean },
): Promise<McpOutput<"settle_thread">> {
  const { messageId, conversationId } = await setMessageSettled(ctx, identity, agent, {
    ...input,
    replies: "root",
  });
  const [root] = await joinSettler(
    ctx.db.select(settlerSelection(identity.userId)).from(messagingMessages).$dynamic(),
  ).where(eq(messagingMessages.id, messageId));
  return { messageId, conversationId, settled: root ? settledOf(root) : null };
}
