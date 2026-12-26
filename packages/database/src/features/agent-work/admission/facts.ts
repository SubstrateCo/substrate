import type { TurnPlace } from "@substrate/contracts/agent-tools";
import { liveTurnStatuses, parseSessionKey, sessionKeys } from "@substrate/contracts/agent-work";
import { isDirectConversation } from "@substrate/contracts/messaging/input";

import { activeActorCondition } from "../../../core/actors/access";
import { actors } from "../../../core/actors/schema";
import { harnessAgent, userAgents } from "../../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { threadAgentParticipant, visibleConversations } from "../../messaging/access";
import { messagingConversations, messagingParticipants } from "../../messaging/schema";
import { createMessagingService } from "../../messaging/service";
import { agentSessions } from "../queue/sessions.schema";
import { agentWorkItems } from "../queue/work-items.schema";
import { agentTurns } from "../turns/turns.schema";
import { step, type WorkFailure } from "../workflow";
import type {
  AdmissionInput,
  MessageFacts,
  MessageTrigger,
  RecordTrigger,
  RequestTrigger,
  ThreadTurnFacts,
} from "./admission";
import { delegationOrigin } from "./collaboration";
import { mentionedAgents, type RoutedMessage } from "./messages/addressing";
import { and, asc, eq, exists, inArray, isNull, ne, sql, type SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { DateTime, Effect } from "effect";

const passiveThread = (trigger: MessageTrigger) =>
  trigger.message.threadId !== null && !isDirectConversation(trigger.conversationKind);

const threadTurns = Effect.fn("threadTurns")(function* (
  db: DatabaseExecutor,
  rootId: string,
  userAgentIds: string[],
) {
  const rows = yield* step(() =>
    db
      .select({
        userAgentId: agentTurns.userAgentId,
        id: agentTurns.id,
        kind: agentTurns.kind,
        status: agentTurns.status,
        handoff: agentTurns.handoff,
        since: sql<Date>`coalesce(${agentTurns.startedAt}, ${agentTurns.createdAt})`.mapWith(
          agentTurns.createdAt,
        ),
        passiveBatches: sql<number>`(
        select count(*) from ${agentWorkItems}
        where ${agentWorkItems.turnId} = ${agentTurns.id} and ${agentWorkItems.source} = 'thread_context'
      )`.mapWith(Number),
      })
      .from(agentTurns)
      .innerJoin(agentSessions, eq(agentSessions.id, agentTurns.sessionId))
      .where(
        and(
          inArray(agentTurns.userAgentId, userAgentIds),
          eq(agentSessions.key, sessionKeys.thread(rootId)),
          inArray(agentTurns.status, [...liveTurnStatuses]),
        ),
      ),
  );
  return new Map<string, ThreadTurnFacts>(
    rows.map(({ userAgentId, ...turn }) => [userAgentId, turn]),
  );
});

export const messageInputsEffect = Effect.fn("messageInputsEffect")(function* (
  db: DatabaseExecutor,
  trigger: RoutedMessage,
): Effect.fn.Return<Extract<AdmissionInput, { type: "message" }>[], WorkFailure> {
  const { author, message } = trigger;
  const passive = passiveThread(trigger);
  const mentioned = trigger.resolvedAgent ? null : mentionedAgents(message.body);
  const resolveDelegation =
    author.kind === "agent" && !trigger.resolvedPeer && (mentioned?.size ?? 0) > 0;
  let origin = trigger.resolvedPeer ?? null;
  if (resolveDelegation) {
    const now = yield* DateTime.nowAsDate;
    origin = yield* step(() =>
      delegationOrigin(
        db,
        trigger.organizationId,
        author.actorEntityId,
        message.originTurnId,
        now,
        "publish",
        message.requestId,
      ),
    );
  }
  const delegation = origin?.approvedOnly ? null : origin;
  if (trigger.resolvedAgent) {
    return [
      {
        type: "message",
        trigger,
        facts: {
          agent: trigger.resolvedAgent,
          delegation,
          mentioned: true,
          disabled: [],
          threadTurn: null,
        },
      },
    ];
  }
  const owner = author.kind === "human" ? author.userId : delegation?.ownerUserId;
  if (trigger.ownerMentionOnly && (!owner || !mentioned!.size)) return [];
  const hasRoute = passive || delegation;
  if (author.kind === "agent" && !hasRoute) return [];
  const restrictHumanMentions =
    author.kind === "human" &&
    !trigger.ownerMentionOnly &&
    !trigger.implicitActorId &&
    mentioned!.size > 0 &&
    !isDirectConversation(trigger.conversationKind);
  const rows = yield* step(() =>
    db
      .select({
        actorId: actors.entityId,
        organizationId: actors.organizationId,
        userAgentId: userAgents.id,
        ownerUserId: userAgents.userId,
      })
      .from(messagingParticipants)
      .innerJoin(actors, eq(actors.entityId, messagingParticipants.actorEntityId))
      .innerJoin(userAgents, and(eq(userAgents.id, actors.userAgentId), harnessAgent))
      .where(
        and(
          threadAgentParticipant(message),
          activeActorCondition(actors),
          trigger.inferred ? eq(userAgents.proactiveEnabled, true) : undefined,
          trigger.implicitActorId ? eq(actors.entityId, trigger.implicitActorId) : undefined,
          trigger.ownerMentionOnly
            ? and(eq(userAgents.userId, owner!), inArray(actors.entityId, [...mentioned!]))
            : undefined,
          restrictHumanMentions ? inArray(actors.entityId, [...mentioned!]) : undefined,
          trigger.conversationKind === "discussion" || message.threadId
            ? exists(
                db
                  .select({ id: messagingConversations.id })
                  .from(messagingConversations)
                  .where(
                    and(
                      eq(messagingConversations.id, message.conversationId),
                      visibleConversations(db, {
                        userId: userAgents.userId,
                        organizationId: actors.organizationId,
                      }),
                    ),
                  ),
              )
            : undefined,
          eq(actors.organizationId, trigger.organizationId),
          author.kind === "agent" ? ne(actors.entityId, author.actorEntityId) : undefined,
          author.kind === "human" && (!passive || mentioned!.size > 0) && !trigger.ownerMentionOnly
            ? eq(userAgents.userId, author.userId)
            : undefined,
        ),
      ),
  );
  if (!rows.length) return [];
  const turns =
    passive &&
    message.threadId &&
    !trigger.ownerMentionOnly &&
    !trigger.implicitActorId &&
    !(author.kind === "human" && mentioned!.size)
      ? yield* threadTurns(
          db,
          message.threadId,
          rows.map((row) => row.userAgentId),
        )
      : new Map<string, ThreadTurnFacts>();
  return rows.map((agent) => ({
    type: "message",
    trigger,
    facts: {
      agent,
      delegation,
      mentioned: mentioned!.has(agent.actorId) || trigger.implicitActorId === agent.actorId,
      disabled: [],
      threadTurn: turns.get(agent.userAgentId) ?? null,
    },
  }));
});

/** The responsible agent and its private destination, with verified delegation when needed. */
export const recordInputsEffect = Effect.fn("recordInputsEffect")(function* (
  db: DatabaseExecutor,
  trigger: RecordTrigger,
): Effect.fn.Return<Extract<AdmissionInput, { type: "record" }>[], WorkFailure> {
  const { changedBy, responsible: agent } = trigger;
  const byOwner = changedBy.kind === "human" && changedBy.userId === agent.ownerUserId;
  let delegation: MessageFacts["delegation"] = null;
  if (
    changedBy.kind === "agent" &&
    changedBy.actorEntityId !== agent.actorId &&
    trigger.entity.type === "task"
  ) {
    const now = yield* DateTime.nowAsDate;
    delegation = yield* step(() =>
      delegationOrigin(
        db,
        trigger.organizationId,
        changedBy.actorEntityId,
        trigger.originTurnId,
        now,
      ),
    );
  }
  const authorized = byOwner || delegation?.ownerUserId === agent.ownerUserId;
  let conversationId = authorized ? yield* ownerDirectMessageEffect(db, agent) : null;
  if (authorized && !conversationId && trigger.entity.type === "task") {
    const dm = yield* step(() =>
      createMessagingService(db, {
        userId: agent.ownerUserId,
        organizationId: agent.organizationId,
      }).createConversation({ kind: "agent_dm", agentIds: [agent.userAgentId] }),
    );
    conversationId = dm.id;
  }
  const place = conversationId ? { conversationId, threadId: null } : null;
  return [{ type: "record", trigger, facts: { agent, place, delegation } }];
});

/**
 * The owner's existing DM with their agent. Admission only reads it: opening a conversation is not
 * a side effect of someone's record write.
 */
export const ownerDirectMessageEffect = Effect.fn("ownerDirectMessageEffect")(function* (
  db: DatabaseExecutor,
  agent: Pick<RecordTrigger["responsible"], "actorId" | "organizationId" | "ownerUserId">,
) {
  const [row] = yield* step(() => ownerDirectMessageQuery(db, agent));
  return row?.id ?? null;
});

export function ownerDirectMessageQuery(
  db: DatabaseExecutor,
  agent: {
    actorId: string | SQLWrapper;
    organizationId: string | SQLWrapper;
    ownerUserId: string | SQLWrapper;
  },
) {
  const owner = alias(messagingParticipants, "owner_participant");
  const ownerActor = alias(actors, "owner_actor");
  return db
    .select({ id: messagingConversations.id })
    .from(messagingConversations)
    .innerJoin(
      messagingParticipants,
      and(
        eq(messagingParticipants.conversationId, messagingConversations.id),
        eq(messagingParticipants.actorEntityId, agent.actorId),
        isNull(messagingParticipants.leftAt),
      ),
    )
    .innerJoin(
      owner,
      and(eq(owner.conversationId, messagingConversations.id), isNull(owner.leftAt)),
    )
    .innerJoin(
      ownerActor,
      and(
        eq(ownerActor.organizationId, agent.organizationId),
        eq(ownerActor.entityId, owner.actorEntityId),
        eq(ownerActor.userId, agent.ownerUserId),
      ),
    )
    .where(
      and(
        eq(messagingConversations.kind, "agent_dm"),
        eq(messagingConversations.organizationId, agent.organizationId),
      ),
    )
    .orderBy(asc(messagingConversations.createdAt))
    .limit(1);
}

export function requestPlace(trigger: RequestTrigger): TurnPlace | null {
  const { request } = trigger;
  const key = parseSessionKey(request.sessionKey);
  if (!request.conversationId || !key) return null;
  return {
    conversationId: request.conversationId,
    threadId: key.kind === "thread" ? key.id : null,
  };
}
