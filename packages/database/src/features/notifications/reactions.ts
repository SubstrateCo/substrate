import type { RepositoryContext } from "../../core/repository-context";
import { notify } from "./effects";

/** One feed event per reactor, message and emoji, regardless of repeated toggles. */
export async function notifyReaction(
  ctx: RepositoryContext,
  message: {
    id: string;
    authorActorEntityId: string;
    conversationId: string;
    threadId: string | null;
  },
  conversationOrganizationId: string,
  emoji: string,
) {
  if (message.authorActorEntityId === ctx.scope.actorEntityId) return;
  const reactionActor = {
    organizationId: ctx.scope.organizationId,
    entityId: ctx.scope.actorEntityId,
  };
  await notify(
    ctx,
    [{ kind: "reaction", recipients: [{ actorEntityId: message.authorActorEntityId }] }],
    {
      messageId: message.id,
      conversationId: message.conversationId,
      threadId: message.threadId,
      conversationOrganizationId,
      eventKey: `reaction:${message.id}:${ctx.scope.actorEntityId}:${emoji}`,
    },
    {
      reactionEmoji: emoji,
      reactionActor,
      actor: reactionActor,
    },
  );
}
