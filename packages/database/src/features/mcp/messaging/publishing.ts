import type { McpInput, McpOutput } from "@substrate/contracts/agent-tools/tools";
import { askRequestPayload, parseSessionKey } from "@substrate/contracts/agent-work";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { requireOpenRecord } from "../../../core/entities/archive";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { messageReferences } from "../../../core/text/references";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { collaborationHeld } from "../../agent-work/admission/collaboration";
import { mentionedAgents } from "../../agent-work/admission/messages/addressing";
import { agentSessions } from "../../agent-work/queue/sessions.schema";
import { agentWorkItems } from "../../agent-work/queue/work-items.schema";
import { createAsyncRequest } from "../../agent-work/requests/async-requests";
import { agentSubscriptions } from "../../agent-work/subscriptions/subscriptions.schema";
import { agentTurns } from "../../agent-work/turns/turns.schema";
import { sourceThreadDiscussion } from "../../messaging/discussion-target";
import { ensureDiscussion } from "../../messaging/discussions";
import { messagingMessages } from "../../messaging/schema";
import { replyTarget, turnPlace, type ServerTurn } from "../execution/turn";
import { messageFiles } from "../files";
import { agentWrites } from "../projects/writes";
import { and, eq, isNull, sql } from "drizzle-orm";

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

export async function fixedReplyTarget(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  input: McpInput<"reply">,
) {
  if (!input.to?.recordId) return;
  await ctx.requireAccess(input.to.recordId, "comment");
  await requireOpenRecord(ctx, input.to.recordId);
  const fixed = await sourceThreadDiscussion(ctx, identity, input.to.recordId);
  if (!fixed) return;
  if (!fixed.conversationId || !fixed.threadId) throw new AccessDeniedError();
  if (
    input.to.conversationId ||
    input.topLevel ||
    (input.to.threadId && input.to.threadId !== fixed.threadId)
  )
    throw new ValidationError(
      "This record has a fixed main discussion. Use to.recordId alone to reply in its source thread.",
    );
  return { conversationId: fixed.conversationId, threadId: fixed.threadId };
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
    origin: { turnId: turn.turnId, sessionKey: turn.sessionKey },
  };
  /**
   * A background turn or private assignment without a thread: its first reply is a new
   * top-level message, and its later replies go under that message. Null for every other turn.
   */
  async function threadStart() {
    const place = turnPlace(turn);
    const assignment = turn.sessionKind === "task" && turn.privateDestination;
    if ((!assignment && turn.kind !== "unattended") || !place || place.threadId) return null;
    const [started] = await ctx.db
      .select({ id: messagingMessages.id })
      .from(messagingMessages)
      .where(
        and(
          eq(messagingMessages.conversationId, place.conversationId),
          eq(messagingMessages.originTurnId, turn.turnId),
          isNull(messagingMessages.threadId),
        ),
      )
      .limit(1);
    return { conversationId: place.conversationId, threadId: started?.id ?? null };
  }

  /**
   * The thread a subscription's first report started stays the place of its session and of the
   * subscription: later reports go under the first one. Every other background turn, such as a
   * routine run, a wake or a review, starts a new top-level message each time.
   */
  async function keepThread(conversationId: string, threadId: string) {
    const kind = parseSessionKey(turn.sessionKey);
    if (kind?.kind !== "subscription") return;
    await ctx.db
      .update(agentSessions)
      .set({ destinationConversationId: conversationId, destinationThreadId: threadId })
      .where(eq(agentSessions.id, turn.sessionId));
    await ctx.db
      .update(agentSubscriptions)
      .set({ destinationThreadId: threadId })
      .where(
        and(
          eq(agentSubscriptions.id, kind.id),
          eq(agentSubscriptions.userAgentId, agent.userAgentId),
          eq(agentSubscriptions.destinationConversationId, conversationId),
          isNull(agentSubscriptions.destinationThreadId),
        ),
      );
  }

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
      const starts = input.to || input.topLevel ? null : await threadStart();
      const destination = await fixedReplyTarget(ctx, identity, input);
      const target =
        starts ??
        replyTarget(
          turn,
          destination ??
            (input.to && {
              conversationId: await replyConversation(ctx, input.to),
              threadId: input.to.threadId,
            }),
          input.topLevel,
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
          // The tool call claimed the ledger row of this request ID in this transaction.
          freshRequest: true,
        });
      } catch (error) {
        if (error instanceof AccessDeniedError && !input.to && messageReferences(input.body).length)
          throw Object.assign(new ValidationError(mentionRejected), { cause: error });
        throw error;
      }
      if (starts && !starts.threadId) await keepThread(message.conversationId, message.id);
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
      // The home host made this call on its own live turn: it has the result, so it needs no
      // reconcile. Admission of the message hints separately when it queues work. A question
      // needs the owner.
      ctx.effects.hint({
        audience: realtimeKeys.user(identity.userId),
        domain: "agent-work",
        scope: questionId ? "host-attention" : "host",
        workOrganizationId: identity.organizationId,
      });
      const mentions = [...mentionedAgents(input.body)];
      const deliveries = mentions.length
        ? await ctx.db
            .select({
              actorId: agentWorkItems.agentActorEntityId,
              held: collaborationHeld(agentWorkItems.collaborationRootTurnId),
              remaining:
                sql<number>`greatest(0,${agentTurns.collaborationLimit}-${agentTurns.collaborationSteps})`.mapWith(
                  Number,
                ),
            })
            .from(agentWorkItems)
            .innerJoin(agentTurns, eq(agentTurns.id, agentWorkItems.collaborationRootTurnId))
            .where(
              and(
                eq(agentWorkItems.source, "agent_message"),
                eq(agentWorkItems.ownerUserId, identity.userId),
                sql`${agentWorkItems.sourceRef}->>'messageId'=${message.id}`,
              ),
            )
        : [];
      return {
        delegation: mentions.map((actorId) => {
          const delivery = deliveries.find((entry) => entry.actorId === actorId);
          let status: "refused" | "held" | "queued" = "refused";
          if (delivery) status = delivery.held ? "held" : "queued";
          return {
            actorId,
            status,
            remainingSteps: delivery?.remaining,
          };
        }),
        messageId: message.id,
        conversationId: message.conversationId,
        threadId: message.threadId,
        questionId,
        createdAt: message.createdAt.toISOString(),
        // A reply without attachment sources posted none.
        attachments: input.attachments?.length
          ? ((await messageFiles(ctx.db, [message.id])).get(message.id) ?? [])
          : [],
      };
    },
  };
}
