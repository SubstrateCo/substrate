import type { TurnPlace } from "@substrate/contracts/agent-tools";
import {
  liveTurnStatuses,
  parseSessionKey,
  sessionKeys,
  subscriptionTiming,
} from "@substrate/contracts/agent-work";
import type { AgentTriggerKind } from "@substrate/contracts/agents";
import { isDirectConversation } from "@substrate/contracts/messaging/input";

import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { messageReferences } from "../../../core/text/references";
import { userAgentTriggers } from "../../agents/triggers.schema";
import { liveAgentMember } from "../../messaging/access";
import { messagingConversations, messagingParticipants } from "../../messaging/schema";
import { agentSessions } from "../sessions.schema";
import { agentTurns } from "../turns.schema";
import { agentWorkItems } from "../work-items.schema";
import type {
  AdmissionInput,
  MessageTrigger,
  RecordTrigger,
  RequestTrigger,
  ThreadTurnFacts,
} from "./admission";
import { threadParticipation } from "./thread-participation";
import { and, asc, count, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

const passiveThread = (trigger: MessageTrigger) =>
  trigger.message.threadId !== null && !isDirectConversation(trigger.conversationKind);

async function threadTurns(db: DatabaseExecutor, rootId: string, userAgentIds: string[]) {
  const rows = await db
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
    );
  return new Map<string, ThreadTurnFacts>(
    rows.map(({ userAgentId, ...turn }) => [userAgentId, turn]),
  );
}

export async function messageInputs(
  db: DatabaseExecutor,
  trigger: MessageTrigger,
): Promise<Extract<AdmissionInput, { type: "message" }>[]> {
  const { author, message } = trigger;
  const passive = passiveThread(trigger);
  if (author.kind === "agent" && !passive) return [];
  const rows = await db
    .select({
      actorId: actors.entityId,
      organizationId: actors.organizationId,
      userAgentId: userAgents.id,
      ownerUserId: userAgents.userId,
      participatedInThread: threadParticipation(db, trigger),
      disabled: sql<AgentTriggerKind[]>`coalesce((
        select array_agg(${userAgentTriggers.kind}) from ${userAgentTriggers}
        where ${userAgentTriggers.userAgentId} = ${userAgents.id} and not ${userAgentTriggers.enabled}
      ), '{}')`,
    })
    .from(messagingParticipants)
    .innerJoin(actors, eq(actors.entityId, messagingParticipants.actorEntityId))
    .innerJoin(userAgents, eq(userAgents.id, actors.userAgentId))
    .where(
      and(
        liveAgentMember(message.conversationId),
        eq(actors.organizationId, trigger.organizationId),
        author.kind === "agent" ? ne(actors.entityId, author.actorEntityId) : undefined,
        author.kind === "human" && !passive ? eq(userAgents.userId, author.userId) : undefined,
      ),
    );
  if (!rows.length) return [];
  const turns =
    passive && message.threadId
      ? await threadTurns(
          db,
          message.threadId,
          rows.map((row) => row.userAgentId),
        )
      : new Map<string, ThreadTurnFacts>();
  const mentioned = new Set(
    messageReferences(message.body)
      .filter((reference) => reference.kind === "agent")
      .map((reference) => reference.id),
  );
  return rows.map(({ disabled, participatedInThread, ...agent }) => ({
    type: "message",
    trigger,
    facts: {
      agent,
      mentioned: mentioned.has(agent.actorId),
      participatedInThread,
      disabled,
      threadTurn: turns.get(agent.userAgentId) ?? null,
    },
  }));
}

/** The responsible agent, and its owner's DM when its owner made the change. */
export async function recordInputs(
  db: DatabaseExecutor,
  trigger: RecordTrigger,
): Promise<Extract<AdmissionInput, { type: "record" }>[]> {
  const { changedBy, responsible: agent } = trigger;
  const byOwner = changedBy.kind === "human" && changedBy.userId === agent.ownerUserId;
  const conversationId = byOwner ? await ownerDirectMessage(db, agent) : null;
  const place = conversationId ? { conversationId, threadId: null } : null;
  return [{ type: "record", trigger, facts: { agent, place } }];
}

/** Subscription turns the agent started in the budget window before now. */
export async function subscriptionTurnsStarted(
  db: DatabaseExecutor,
  userAgentId: string,
  now: Date,
) {
  const [row] = await db
    .select({ count: count() })
    .from(agentTurns)
    .innerJoin(agentSessions, eq(agentSessions.id, agentTurns.sessionId))
    .where(
      and(
        eq(agentTurns.userAgentId, userAgentId),
        gt(agentTurns.createdAt, new Date(now.getTime() - subscriptionTiming.budgetWindowMs)),
        eq(agentSessions.kind, "subscription"),
      ),
    );
  return row?.count ?? 0;
}

/**
 * The owner's existing DM with their agent. Admission only reads it: opening a conversation is not
 * a side effect of someone's record write.
 */
export async function ownerDirectMessage(
  db: DatabaseExecutor,
  agent: Pick<RecordTrigger["responsible"], "actorId" | "organizationId" | "ownerUserId">,
) {
  const owner = alias(messagingParticipants, "owner_participant");
  const ownerActor = alias(actors, "owner_actor");
  const [row] = await db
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
  return row?.id ?? null;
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
