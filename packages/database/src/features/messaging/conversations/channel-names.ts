import { conversationInput } from "@substrate/contracts/messaging/input";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { entities } from "../../../core/entities/schema";
import { humanAdminActors } from "../../../core/organizations/roles";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { AccessDeniedError } from "../../../errors";
import { claimConversationChange, loadConversation } from "../access";
import { requireActiveChannel } from "../channel-record";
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

export async function updateChannel(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  input: { conversationId: string; name?: string; private?: false },
) {
  const name = conversationInput.shape.name.unwrap().optional().parse(input.name);
  return ctx.transaction(async (tx) => {
    const current = await requireChannelRename(tx, identity, input.conversationId);
    await tx.requireStructuralAccess(current.id, "owner");
    await claimConversationChange(tx.db, current);
    await requireActiveChannel(tx.db, current);
    if (name !== undefined)
      await tx.db
        .update(entities)
        .set({ title: name, updatedAt: new Date() })
        .where(eq(entities.entityId, current.id));
    if (input.private === false && current.private) {
      await tx.db
        .update(messagingConversations)
        .set({ private: false })
        .where(eq(messagingConversations.id, current.id));
      tx.effects.hint({ audience: realtimeKeys.conversation(current.id), domain: "access" });
    }
    tx.effects.hint({ audience: realtimeKeys.conversation(current.id), domain: "messaging" });
    if (current.private)
      for (const admin of await humanAdminActors(tx.db, [current.organizationId]))
        tx.effects.hint({
          audience: realtimeKeys.actor(admin.organizationId, admin.actorId),
          domain: "messaging",
          scope: "members",
          conversationId: current.id,
        });
    return {
      conversationId: current.id,
      name: name ?? current.name!,
      private: input.private ?? current.private,
    };
  });
}
