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
    await tx.requireStructuralAccess(current.id, "owner");
    await claimConversationChange(tx.db, current);
    await requireActiveChannel(tx.db, current);
    await tx.db
      .update(entities)
      .set({ title: name, updatedAt: new Date() })
      .where(eq(entities.entityId, current.id));
    // A name shows in lists, search, other conversations' mention chips, notifications and agent
    // work, so readers refresh everything about the channel. A public channel's readers are its
    // workspace; of a private one, only the admins' managed list shows it besides its readers.
    tx.effects.hint({ audience: realtimeKeys.conversation(current.id), domain: "messaging" });
    if (current.private)
      for (const admin of await humanAdminActors(tx.db, [current.organizationId]))
        tx.effects.hint({
          audience: realtimeKeys.actor(admin.organizationId, admin.actorId),
          domain: "messaging",
          scope: "members",
          conversationId: current.id,
        });
    return { conversationId: current.id, name };
  });
}
