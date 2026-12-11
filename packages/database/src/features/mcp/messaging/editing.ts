import type { McpInput, McpOutput } from "@substrate/contracts/agent-tools/tools";
import type { ActorType } from "@substrate/contracts/records";

import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { ValidationError } from "../../../errors";
import { requireMessage } from "../../messaging/access";
import { mutateMessageAs } from "../../messaging/messages/editing/message-mutations";
import { iso } from "../formatting";

/** An agent edits only messages its own actor posted. */
export async function editOwnMessage(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  agent: { entityId: string; type: ActorType },
  input: McpInput<"edit_message">,
): Promise<McpOutput<"edit_message">> {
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
