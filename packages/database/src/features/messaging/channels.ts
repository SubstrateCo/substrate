import { realtimeKeys } from "@substrate/contracts/realtime";

import { setArchived } from "../../core/entities/archive";
import { entities } from "../../core/entities/schema";
import { humanAdminActors } from "../../core/organizations/roles";
import type { RepositoryContext } from "../../core/repository-context";
import { idempotentRequests } from "../../core/requests/schema";
import { AccessDeniedError, ValidationError } from "../../errors";
import { hintChannelWork } from "../agent-work/channel-archive";
import { withRemovalHints } from "../realtime/routing";
import { claimConversation } from "./access";
import { and, eq } from "drizzle-orm";

/** The caller claims owner management or host organization cleanup before the conversation. */
export async function archiveChannel(
  ctx: RepositoryContext,
  conversationId: string,
  archived: boolean,
) {
  const conversation = await claimConversation(ctx.db, conversationId);
  if (conversation.kind !== "channel") throw new ValidationError("Only channels can be archived.");
  const [entity] = await ctx.db
    .select()
    .from(entities)
    .where(
      and(
        eq(entities.organizationId, conversation.organizationId),
        eq(entities.entityId, conversationId),
      ),
    );
  if (!entity) throw new AccessDeniedError();
  if (!(await setArchived(ctx, { entity }, archived))) return;
  ctx.effects.hint({ audience: realtimeKeys.conversation(conversationId), domain: "messaging" });
  for (const admin of await humanAdminActors(ctx.db, [conversation.organizationId]))
    ctx.effects.hint({
      audience: realtimeKeys.actor(admin.organizationId, admin.actorId),
      domain: "access",
    });
  await hintChannelWork(ctx, conversationId);
}

export async function deleteChannel(ctx: RepositoryContext, conversationId: string) {
  const conversation = await claimConversation(ctx.db, conversationId);
  if (conversation.kind !== "channel") throw new ValidationError("Choose a channel.");
  await withRemovalHints(
    ctx.db,
    [conversation],
    async () => {
      await ctx.db
        .update(idempotentRequests)
        .set({ entityId: null })
        .where(
          and(
            eq(idempotentRequests.organizationId, conversation.organizationId),
            eq(idempotentRequests.entityId, conversationId),
          ),
        );
      await ctx.db
        .delete(entities)
        .where(
          and(
            eq(entities.organizationId, conversation.organizationId),
            eq(entities.entityId, conversationId),
          ),
        );
    },
    { deleted: true },
  );
}
