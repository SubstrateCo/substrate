import type { McpInput, McpOutput } from "@substrate/contracts/agent-tools/tools";
import { askRequestPayload } from "@substrate/contracts/agent-work";
import { realtimeKeys } from "@substrate/contracts/realtime";

import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { messageReferences } from "../../../core/text/references";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { createAsyncRequest } from "../../agent-work/requests/async-requests";
import { ensureDiscussion } from "../../messaging/discussions";
import { replyTarget, type ServerTurn } from "../execution/turn";
import { messageFiles } from "../files";
import { agentWrites } from "../projects/writes";

type Agent = Parameters<typeof agentWrites>[2];

const mentionRejected =
  "The message was not posted: one of its @[...] mentions cannot be used here. A thread mention needs the root message of a channel thread that has replies. A channel mention needs a channel, not a DM or group. A person must be able to see this conversation. A task or project must be one you can read. Remove that mention, or write the name as plain text, and send again.";

/** The conversation reply.to names: a conversation, or a record's discussion, opened if needed. */
export async function replyConversation(
  ctx: RepositoryContext,
  to: { conversationId?: string; recordId?: string },
) {
  if (!to.conversationId === !to.recordId)
    throw new ValidationError("Set to.conversationId or to.recordId, not both.");
  return to.conversationId ?? ensureDiscussion(ctx, to.recordId!);
}

export function publishingTools(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  agent: Agent & { userAgentId: string },
  turn: ServerTurn,
) {
  const scope = {
    organizationId: identity.organizationId,
    userAgentId: agent.userAgentId,
    ownerUserId: identity.userId,
    agentActorEntityId: agent.entityId,
    sessionKey: turn.sessionKey,
    turnId: turn.turnId,
  };
  return {
    async reply(input: McpInput<"reply">): Promise<McpOutput<"reply">> {
      if (input.ask && turn.kind === "unattended")
        throw new ValidationError("Background work cannot ask your owner. Reply without ask.");
      if (input.attachments?.length && turn.kind === "unattended")
        throw new ValidationError(
          "Background work cannot share attachments. Reply without attachments.",
        );
      if (!input.body.trim() && !input.attachments?.length)
        throw new ValidationError("Set body or include at least one attachment.");
      const target = replyTarget(
        turn,
        input.to && {
          conversationId: await replyConversation(ctx, input.to),
          threadId: input.to.threadId,
        },
      );
      let message;
      try {
        message = await agentWrites(ctx, identity, agent).postMessage({
          conversationId: target.conversationId,
          threadId: target.threadId ?? undefined,
          body: input.body,
          requestId: input.requestId,
          originTurnId: turn.turnId,
          attachmentSources: input.attachments,
        });
      } catch (error) {
        if (error instanceof AccessDeniedError && !input.to && messageReferences(input.body).length)
          throw Object.assign(new ValidationError(mentionRejected), { cause: error });
        throw error;
      }
      const questionId = input.ask
        ? await createAsyncRequest(ctx.db, {
            ...scope,
            place: {
              conversationId: message.conversationId,
              threadId: message.threadId,
              anchorMessageId: message.id,
            },
            request: { kind: "question", payload: askRequestPayload(input.ask) },
          })
        : null;
      ctx.effects.hint({ audience: realtimeKeys.user(identity.userId), domain: "agent-work" });
      return {
        messageId: message.id,
        conversationId: message.conversationId,
        threadId: message.threadId,
        questionId,
        createdAt: message.createdAt.toISOString(),
        attachments: (await messageFiles(ctx.db, [message.id])).get(message.id) ?? [],
      };
    },
  };
}
