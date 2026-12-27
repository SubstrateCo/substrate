import { mcpTools, type McpInput, type McpOutput } from "@substrate/contracts/agent-tools/tools";
import type { ActorType } from "@substrate/contracts/records";

import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { ValidationError } from "../../../errors";
import { requireMessage } from "../../messaging/access";
import { mutateMessageAs } from "../../messaging/messages/editing/message-mutations";
import { iso } from "../formatting";
import { messagingBatch } from "./batch";

/** An agent edits only messages its own actor posted. */
export async function editOwnMessage(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  agent: { entityId: string; type: ActorType },
  input: { messageId: string; body: string },
): Promise<Exclude<McpOutput<"update_messages">, { records: unknown }>> {
  const { message } = await requireMessage(ctx.db, identity, input.messageId);
  if (message.authorActorEntityId !== agent.entityId)
    throw new ValidationError(
      "You can edit only messages you posted. To answer or correct someone else's message, post a new message with reply.",
    );
  if (message.deletedAt)
    throw new ValidationError("This message was deleted, so it cannot be edited.");
  const updated = await mutateMessageAs(ctx, identity, agent, message.id, input.body);
  return {
    messageId: updated.id,
    conversationId: updated.conversationId,
    threadId: updated.threadId,
    editedAt: updated.editedAt ? iso(updated.editedAt) : null,
  };
}

export function editOwnMessages(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  agent: { entityId: string; type: ActorType },
  input: McpInput<"update_messages">,
) {
  const { requestId: _requestId, updates, ...single } = input;
  const items = updates ?? [
    mcpTools.update_messages.input.shape.updates.unwrap().element.parse(single),
  ];
  return messagingBatch(
    ctx,
    items,
    !!updates,
    (tx, item) => editOwnMessage(tx, identity, agent, item),
    (item) => item.messageId,
  );
}
