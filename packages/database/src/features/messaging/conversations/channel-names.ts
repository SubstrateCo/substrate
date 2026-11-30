import { conversationInput } from "@substrate/contracts/messaging/input";
import { realtimeKeys } from "@substrate/contracts/realtime";

import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { AccessDeniedError } from "../../../errors";
import { claimConversationChange, loadConversation } from "../access";
import { canRenameChannel, viewerOf } from "../policy";
import { messagingConversations } from "../schema";
import { eq } from "drizzle-orm";

export async function requireChannelRename(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  conversationId: string,
) {
  const conversation = await loadConversation(ctx.db, identity, conversationId);
  if (!canRenameChannel(conversation, viewerOf(identity, false))) throw new AccessDeniedError();
  return conversation;
}

export async function renameChannel(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  input: { conversationId: string; name: string },
) {
  const name = conversationInput.shape.name.unwrap().parse(input.name);
  return ctx.transaction(async (tx) => {
    const current = await requireChannelRename(tx, identity, input.conversationId);
    await claimConversationChange(tx.db, current);
    await tx.db
      .update(messagingConversations)
      .set({ name })
      .where(eq(messagingConversations.id, current.id));
    tx.effects.hint({ audience: realtimeKeys.conversation(current.id), domain: "messaging" });
    tx.effects.hint({
      audience: realtimeKeys.organization(current.organizationId),
      domain: "messaging",
    });
    return { conversationId: current.id, name };
  });
}
