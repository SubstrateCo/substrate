import { earliestRefresh, liveTurnStatuses } from "@substrate/contracts/agent-work";
import type {
  AgentActivityView,
  AgentActivityFilters,
  AgentConversationWorkView,
  AgentWorkItemView,
  AgentWorkSessionView,
  AgentWorkTurnView,
  TurnOutputView,
} from "@substrate/contracts/agent-work";

import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { deviceOnline } from "../../../core/devices/repository";
import { desktopDevices } from "../../../core/devices/schema";
import { entities } from "../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { activeScopeActorCondition } from "../../../core/permissions/visibility";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { visibleConversations } from "../../messaging/access";
import { messagingMessages, messagingConversations } from "../../messaging/schema";
import { attentionHold } from "../admission/activity";
import { availableSlots } from "../host/claims/execution-slots";
import type { TurnRow } from "../host/held-turn";
import { conversationPresence } from "../presence/presence";
import { openStatuses, ownerBatchWindowMs, type ItemRow } from "../queue/items";
import type { SessionRow } from "../queue/sessions";
import { agentSessions } from "../queue/sessions.schema";
import { agentWorkItems } from "../queue/work-items.schema";
import { answerableBy, queryConversationRequests } from "../requests/request-views";
import { agentRequests } from "../requests/requests.schema";
import { visibleAmong } from "../status/status";
import { turnRequestAnchors, turnSourceMessages } from "../turns/turn-sources";
import { agentTurns } from "../turns/turns.schema";
import { activitySubjects, queueBlocker, sourceFacts } from "./activity-context";
import { executionWarnings, heldReplies } from "./execution-limits";
import {
  and,
  asc,
  desc,
  eq,
  exists,
  getTableColumns,
  gte,
  inArray,
  isNull,
  not,
  notExists,
  or,
  sql,
} from "drizzle-orm";

export const activityPageSize = 30;
const conversationTurnLimit = 50;

const iso = (value: Date | null) => value?.toISOString() ?? null;
const place = (conversationId: string | null, threadId: string | null) =>
  conversationId ? { conversationId, threadId } : null;

export const ownedBy = (
  table: typeof agentSessions | typeof agentTurns | typeof agentWorkItems,
  identity: SessionIdentity,
) => and(eq(table.ownerUserId, identity.userId), eq(table.organizationId, identity.organizationId));

type SessionVisibility = Awaited<ReturnType<typeof sourceFacts>>;

export function sessionVisibility(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  sessions: SessionRow[],
  known?: ReadonlySet<string>,
) {
  return sourceFacts(db, identity, sessions, [], known);
}

function sessionView(session: SessionRow, visible: boolean): AgentWorkSessionView {
  return {
    id: session.id,
    userAgentId: session.userAgentId,
    key: visible ? session.key : null,
    kind: session.kind,
    origin: visible ? place(session.originConversationId, session.originThreadId) : null,
    destination: visible
      ? place(session.destinationConversationId, session.destinationThreadId)
      : null,
    status: session.status,
    resetGeneration: session.resetGeneration,
    resetReason: session.resetReason,
    placeVisible: visible,
    createdAt: session.createdAt.toISOString(),
    updatedAt: session.updatedAt.toISOString(),
  };
}

function itemView(item: ItemRow, visible: boolean): AgentWorkItemView {
  return {
    id: item.id,
    sessionId: item.sessionId,
    turnId: item.turnId,
    source: item.source,
    sourceRef: visible ? item.sourceRef : null,
    lane: item.lane,
    status: item.status,
    held: item.held,
    steered: item.steered,
    reason: visible ? item.reason : null,
    availableAt: item.availableAt.toISOString(),
    createdAt: item.createdAt.toISOString(),
  };
}

export async function turnOutputs(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  turnIds: string[],
  known?: ReadonlySet<string>,
) {
  const { db } = ctx;
  const outputs = new Map<string, TurnOutputView[]>(turnIds.map((id) => [id, []]));
  if (!turnIds.length) return outputs;
  const [messages, requests, records] = await Promise.all([
    db
      .select({
        id: messagingMessages.id,
        turnId: messagingMessages.originTurnId,
        conversationId: messagingMessages.conversationId,
        threadId: messagingMessages.threadId,
        createdAt: messagingMessages.createdAt,
      })
      .from(messagingMessages)
      .where(
        and(inArray(messagingMessages.originTurnId, turnIds), isNull(messagingMessages.deletedAt)),
      ),
    db
      .select({
        id: agentRequests.id,
        turnId: agentRequests.turnId,
        conversationId: agentRequests.conversationId,
        createdAt: agentRequests.createdAt,
      })
      .from(agentRequests)
      .where(
        and(
          inArray(agentRequests.turnId, turnIds),
          eq(agentRequests.ownerUserId, identity.userId),
          eq(agentRequests.organizationId, identity.organizationId),
        ),
      ),
    db
      .select({
        id: entities.entityId,
        turnId: entities.originTurnId,
        entityType: entities.entityType,
        createdAt: entities.createdAt,
      })
      .from(entities)
      .where(
        and(
          inArray(entities.originTurnId, turnIds),
          eq(entities.organizationId, identity.organizationId),
          isNull(entities.deletedAt),
          ctx.readable(entities.entityId),
        ),
      ),
  ]);
  const visible = await visibleAmong(
    db,
    identity,
    [...messages.map((row) => row.conversationId), ...requests.map((row) => row.conversationId)],
    known,
  );
  const found: (TurnOutputView & { turnId: string })[] = [];
  for (const row of messages)
    if (row.turnId && visible.has(row.conversationId))
      found.push({
        kind: "message",
        turnId: row.turnId,
        id: row.id,
        conversationId: row.conversationId,
        threadId: row.threadId,
        createdAt: row.createdAt.toISOString(),
      });
  for (const row of requests)
    if (row.turnId && (row.conversationId === null || visible.has(row.conversationId)))
      found.push({
        kind: "request",
        turnId: row.turnId,
        id: row.id,
        createdAt: row.createdAt.toISOString(),
      });
  for (const row of records)
    if (row.turnId)
      found.push({
        kind: "record",
        turnId: row.turnId,
        entityType: row.entityType,
        id: row.id,
        createdAt: row.createdAt.toISOString(),
      });
  found.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const { turnId, ...output } of found) outputs.get(turnId)?.push(output);
  return outputs;
}

const turnColumns = {
  ...getTableColumns(agentTurns),
  deviceName: sql<
    string | null
  >`(select d.name from ${desktopDevices} d where d.id=${agentTurns.leaseDeviceId} and d.user_id=${agentTurns.ownerUserId})`,
};

async function turnInputs(db: DatabaseExecutor, ids: string[]) {
  if (!ids.length) return [];
  return db
    .select({
      id: agentWorkItems.id,
      sessionId: agentWorkItems.sessionId,
      turnId: agentWorkItems.turnId,
      sourceRef: agentWorkItems.sourceRef,
    })
    .from(agentWorkItems)
    .where(inArray(agentWorkItems.turnId, ids))
    .orderBy(asc(agentWorkItems.createdAt), asc(agentWorkItems.id));
}

async function turnViews(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  turns: (TurnRow & { deviceName: string | null })[],
  sessions: Map<string, SessionRow>,
  visibility?: SessionVisibility,
  knownItems?: Pick<ItemRow, "id" | "turnId" | "sourceRef" | "sessionId">[],
  knownSources?: Awaited<ReturnType<typeof turnSourceMessages>>,
): Promise<AgentWorkTurnView[]> {
  if (!turns.length) return [];
  const ids = turns.map((turn) => turn.id);
  const items = knownItems ?? (await turnInputs(ctx.db, ids));
  const visible =
    visibility ?? (await sourceFacts(ctx.db, identity, [...sessions.values()], items));
  const [outputs, sources, anchors] = await Promise.all([
    turnOutputs(ctx, identity, ids, visible.conversations),
    knownSources ?? turnSourceMessages(ctx.db, ids),
    turnRequestAnchors(ctx.db, ids),
  ]);
  const readable = await visibleAmong(
    ctx.db,
    identity,
    [...sources.values()].flat().map((row) => row.conversationId),
    visible.conversations,
  );
  return turns.map((turn) => {
    const session = sessions.get(turn.sessionId)!;
    const inputs = items.filter((item) => item.turnId === turn.id);
    const shown = visible(session) && inputs.every(visible.canRead);
    const subscriptions = inputs.flatMap(({ sourceRef: ref }) =>
      ref.source === "subscription_event" ? [ref.subscriptionId] : [],
    );
    return {
      id: turn.id,
      sessionId: turn.sessionId,
      userAgentId: turn.userAgentId,
      sessionKind: session.kind,
      sessionKey: shown ? session.key : undefined,
      kind: turn.kind,
      status: turn.status,
      outcome: turn.outcome,
      attempt: turn.attempt,
      generation: turn.generation,
      handoff: turn.handoff,
      itemIds: shown ? inputs.map((item) => item.id) : [],
      wakeReasons: shown ? visible.reasons(inputs) : [],
      inferredReply:
        shown &&
        inputs.some(
          ({ sourceRef }) =>
            sourceRef.source === "owner_message" && sourceRef.reason === "inferred",
        ),
      deviceName: shown ? (turn.deviceName ?? undefined) : undefined,
      subscriptionIds: shown ? [...new Set(subscriptions)] : [],
      matchedMessages: shown ? visible.matchedMessages(inputs) : [],
      outputs: shown ? (outputs.get(turn.id) ?? []) : [],
      sourceMessages: shown
        ? (sources.get(turn.id) ?? []).filter((row) => readable.has(row.conversationId))
        : [],
      requestAnchors: shown ? (anchors.get(turn.id) ?? []) : [],
      resumesTurnId: shown ? turn.resumesTurnId : null,
      activity: shown ? turn.activity : null,
      error: shown ? turn.error : null,
      attentionReason: shown ? turn.attentionReason : null,
      interruption: shown ? turn.interruption : null,
      usage: shown ? turn.usage : null,
      placeVisible: shown,
      createdAt: turn.createdAt.toISOString(),
      startedAt: iso(turn.startedAt),
      finishedAt: iso(turn.finishedAt),
    };
  });
}

async function sessionsOf(db: DatabaseExecutor, ids: string[], known: SessionRow[] = []) {
  const sessions = new Map(known.map((session) => [session.id, session]));
  const missing = [...new Set(ids)].filter((id) => !sessions.has(id));
  if (missing.length)
    for (const row of await db
      .select()
      .from(agentSessions)
      .where(inArray(agentSessions.id, missing)))
      sessions.set(row.id, row);
  return sessions;
}

export async function requireOwnedAgent(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  userAgentId: string,
) {
  const [agent] = await db
    .select({
      id: userAgents.id,
      enabled: userAgents.enabled,
      maxConcurrentTurns: userAgents.maxConcurrentTurns,
    })
    .from(userAgents)
    .where(
      and(
        eq(userAgents.id, userAgentId),
        eq(userAgents.userId, identity.userId),
        eq(userAgents.organizationId, identity.organizationId),
        isNull(userAgents.deletedAt),
      ),
    );
  if (!agent) throw new AccessDeniedError();
  return agent;
}

function parseCursor(cursor: string) {
  const split = cursor.indexOf(":");
  const createdAt = Number(cursor.slice(0, split));
  const id = cursor.slice(split + 1);
  if (split < 1 || !Number.isSafeInteger(createdAt) || !/^[0-9a-f-]{36}$/i.test(id))
    throw new ValidationError("Invalid cursor.");
  return { createdAt: new Date(createdAt), id };
}

async function deviceCounts(
  db: DatabaseExecutor,
  userId: string,
  deviceId: string,
  live: TurnRow[],
  selected: { agentId: string; running: number; waiting: number },
) {
  const running = live.filter(
    (turn) => turn.userAgentId !== selected.agentId && turn.leaseDeviceId === deviceId,
  );
  const inputs = await db
    .select({
      sessionId: agentWorkItems.sessionId,
      turnId: agentWorkItems.turnId,
      sourceRef: agentWorkItems.sourceRef,
      status: agentWorkItems.status,
    })
    .from(agentWorkItems)
    .innerJoin(userAgents, eq(userAgents.id, agentWorkItems.userAgentId))
    .where(
      and(
        eq(agentWorkItems.ownerUserId, userId),
        not(eq(agentWorkItems.userAgentId, selected.agentId)),
        eq(userAgents.userId, userId),
        isNull(userAgents.deletedAt),
        or(
          inArray(
            agentWorkItems.turnId,
            running.map((turn) => turn.id),
          ),
          and(
            eq(userAgents.homeDeviceId, deviceId),
            inArray(agentWorkItems.status, ["pending", "confirmed_unconsumed", "uncertain"]),
          ),
        ),
      ),
    );
  const ids = new Set([...running, ...inputs].map((row) => row.sessionId));
  const counts = { deviceId, running: selected.running, waiting: selected.waiting };
  if (!ids.size) return counts;
  const sessions = await db
    .select(getTableColumns(agentSessions))
    .from(agentSessions)
    .innerJoin(
      actors,
      and(eq(actors.organizationId, agentSessions.organizationId), eq(actors.userId, userId)),
    )
    .where(
      and(
        eq(agentSessions.ownerUserId, userId),
        inArray(agentSessions.id, [...ids]),
        activeScopeActorCondition({
          organizationId: agentSessions.organizationId,
          actorEntityId: actors.entityId,
        }),
      ),
    );
  for (const [organizationId, rows] of Map.groupBy(sessions, (row) => row.organizationId)) {
    const sessionIds = new Set(rows.map((row) => row.id));
    const items = inputs.filter((item) => sessionIds.has(item.sessionId));
    const visible = await sourceFacts(db, { userId, organizationId }, rows, items);
    const readable = new Set(rows.filter(visible).map((row) => row.id));
    const hidden = new Set(
      items.filter((item) => !visible.canRead(item)).map((item) => item.turnId),
    );
    counts.running += running.filter(
      (turn) => readable.has(turn.sessionId) && !hidden.has(turn.id),
    ).length;
    counts.waiting += items.filter(
      (item) =>
        readable.has(item.sessionId) &&
        visible.canRead(item) &&
        item.sourceRef.source !== "thread_context" &&
        ["pending", "confirmed_unconsumed", "uncertain"].includes(item.status),
    ).length;
  }
  return counts;
}

export async function agentActivity(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  userAgentId: string,
  cursor?: string,
  filters: AgentActivityFilters = {},
): Promise<AgentActivityView> {
  const { db } = ctx;
  const agent = await requireOwnedAgent(db, identity, userAgentId);
  const before = cursor === undefined ? undefined : parseCursor(cursor);
  const isCurrent = or(
    inArray(agentTurns.status, [...liveTurnStatuses, "needs_attention"]),
    exists(
      db
        .select({ id: agentRequests.id })
        .from(agentRequests)
        .where(
          and(
            eq(agentRequests.turnId, agentTurns.id),
            eq(agentRequests.ownerUserId, identity.userId),
            eq(agentRequests.organizationId, identity.organizationId),
            answerableBy("answer"),
          ),
        ),
    ),
  )!;
  const rows = await db
    .select(turnColumns)
    .from(agentTurns)
    .where(
      and(
        ownedBy(agentTurns, identity),
        eq(agentTurns.userAgentId, userAgentId),
        not(isCurrent),
        filters.since ? gte(agentTurns.createdAt, new Date(filters.since)) : undefined,
        filters.sessionKind &&
          exists(
            db
              .select({ id: agentSessions.id })
              .from(agentSessions)
              .where(
                and(
                  eq(agentSessions.id, agentTurns.sessionId),
                  eq(agentSessions.kind, filters.sessionKind),
                ),
              ),
          ),
        before &&
          sql`(${agentTurns.createdAt}, ${agentTurns.id}) < (${before.createdAt.toISOString()}::timestamptz, ${before.id}::uuid)`,
      ),
    )
    .orderBy(desc(agentTurns.createdAt), desc(agentTurns.id))
    .limit(activityPageSize + 1);
  const page = rows.slice(0, activityPageSize);
  const last = page.at(-1);
  const nextCursor =
    rows.length > activityPageSize && last ? `${last.createdAt.getTime()}:${last.id}` : null;
  const [current, queued, home, deviceTurns] = before
    ? [[], [], [], []]
    : await Promise.all([
        db
          .select(turnColumns)
          .from(agentTurns)
          .where(
            and(ownedBy(agentTurns, identity), eq(agentTurns.userAgentId, userAgentId), isCurrent),
          )
          .orderBy(desc(agentTurns.createdAt), desc(agentTurns.id)),
        db
          .select({ ...getTableColumns(agentWorkItems), attentionHold: attentionHold(db, "start") })
          .from(agentWorkItems)
          .innerJoin(userAgents, eq(userAgents.id, agentWorkItems.userAgentId))
          .leftJoin(desktopDevices, eq(desktopDevices.id, userAgents.homeDeviceId))
          .where(
            and(
              ownedBy(agentWorkItems, identity),
              eq(agentWorkItems.userAgentId, userAgentId),
              inArray(agentWorkItems.status, ["pending", "confirmed_unconsumed", "uncertain"]),
            ),
          )
          .orderBy(asc(agentWorkItems.createdAt), asc(agentWorkItems.id)),
        db
          .select({ id: desktopDevices.id, name: desktopDevices.name, online: deviceOnline })
          .from(userAgents)
          .innerJoin(
            actors,
            and(
              eq(actors.userAgentId, userAgents.id),
              eq(actors.organizationId, identity.organizationId),
            ),
          )
          .innerJoin(desktopDevices, eq(desktopDevices.id, userAgents.homeDeviceId))
          .where(
            and(
              eq(userAgents.id, agent.id),
              eq(userAgents.userId, identity.userId),
              isNull(userAgents.deletedAt),
            ),
          ),
        db
          .select()
          .from(agentTurns)
          .where(
            and(
              eq(agentTurns.ownerUserId, identity.userId),
              inArray(agentTurns.status, [...liveTurnStatuses]),
            ),
          ),
      ]);
  const sessions = await sessionsOf(db, [
    ...page.map((turn) => turn.sessionId),
    ...current.map((turn) => turn.sessionId),
    ...queued.map((item) => item.sessionId),
  ]);
  const turns = [...current, ...page];
  const turnItems = turns.length
    ? await db
        .select()
        .from(agentWorkItems)
        .where(
          inArray(
            agentWorkItems.turnId,
            turns.map((turn) => turn.id),
          ),
        )
        .orderBy(asc(agentWorkItems.createdAt), asc(agentWorkItems.id))
    : [];
  const visible = await sourceFacts(
    db,
    identity,
    [...sessions.values()],
    [...queued, ...turnItems],
  );
  const sources = await turnSourceMessages(
    db,
    turns.map((turn) => turn.id),
  );
  const subjects = await activitySubjects(
    db,
    identity,
    [...queued, ...turnItems],
    turns,
    sessions,
    visible,
    sources,
  );
  const groups = new Map<string, typeof queued>();
  for (const item of queued) {
    if (
      item.source === "thread_context" ||
      !visible(sessions.get(item.sessionId)!) ||
      !visible.canRead(item)
    )
      continue;
    const key = `${item.sessionId}:${item.goalTurnId ?? ""}:${item.attentionHold ?? ""}`;
    const items = groups.get(key) ?? [];
    items.push(item);
    groups.set(key, items);
  }
  const device = home[0] ?? null;
  const agentSlots = availableSlots(
    deviceTurns.flatMap((turn) =>
      turn.userAgentId === userAgentId ? [{ slot: turn.executionSlot }] : [],
    ),
    agent.maxConcurrentTurns,
  );
  const views = await turnViews(ctx, identity, turns, sessions, visible, turnItems, sources);
  const now = new Date();
  const queue = [...groups.values()].map((items) => {
    const { sessionId, sourceRef } = items[0]!;
    const session = sessions.get(sessionId)!;
    const preview =
      sourceRef.source === "owner_message" ? subjects[sourceRef.messageId] : undefined;
    return {
      sessionId,
      subject: preview ?? subjects[sessionId] ?? null,
      items: items.map((item) => itemView(item, visible(session))),
      wakeReasons: visible.reasons(items),
      matchedMessages: visible.matchedMessages(items),
      ...queueBlocker({
        enabled: agent.enabled,
        device,
        session,
        items,
        live: deviceTurns.find((turn) => turn.sessionId === session.id),
        agentSlots,
        agentLimit: agent.maxConcurrentTurns,
        attention: current.find(
          (turn) => turn.sessionId === sessionId && turn.status === "needs_attention",
        ),
        now,
      }),
    };
  });
  return {
    ...(device && {
      deviceCounts: await deviceCounts(db, identity.userId, device.id, deviceTurns, {
        agentId: userAgentId,
        running: current.filter(
          (turn, index) =>
            turn.leaseDeviceId === device.id &&
            liveTurnStatuses.includes(turn.status) &&
            views[index]?.placeVisible,
        ).length,
        waiting: queue.reduce((count, entry) => count + entry.items.length, 0),
      }),
    }),
    sessions: [...sessions.values()].map((session) => sessionView(session, visible(session))),
    currentTurns: views.slice(0, current.length),
    subjects,
    queue,
    turns: views.slice(current.length),
    nextCursor,
    refreshInMs: earliestRefresh(
      queue.map((entry) =>
        entry.waitReason === "scheduled"
          ? Math.max(
              0,
              Math.min(...entry.items.map((item) => Date.parse(item.availableAt))) -
                ownerBatchWindowMs -
                now.getTime(),
            )
          : null,
      ),
    ),
  };
}

export async function conversationWork(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  conversationId: string,
): Promise<AgentConversationWorkView> {
  const { db } = ctx;
  const prompts = db
    .select({ id: messagingMessages.id })
    .from(messagingMessages)
    .innerJoin(actors, eq(actors.entityId, messagingMessages.authorActorEntityId))
    .where(
      and(
        eq(messagingMessages.conversationId, conversationId),
        eq(actors.userId, identity.userId),
        eq(messagingMessages.authorOrganizationId, identity.organizationId),
        eq(messagingMessages.needsMention, true),
        isNull(messagingMessages.deletedAt),
        isNull(messagingMessages.editedAt),
        notExists(
          db
            .select({ id: sql`1` })
            .from(sql`${messagingMessages} newer`)
            .where(
              sql`newer.thread_id=coalesce(${messagingMessages.threadId},${messagingMessages.id}) and newer.deleted_at is null and (newer.created_at,newer.id)>(${messagingMessages.createdAt},${messagingMessages.id})`,
            ),
        ),
      ),
    )
    .orderBy(desc(messagingMessages.createdAt))
    .limit(20);
  const held = heldReplies(db, conversationId).as("held_replies");
  const [conversation] = await db
    .select({
      needsMentionMessageIds: sql<string[]>`to_json(array${prompts})`,
      held: sql<
        Awaited<ReturnType<typeof heldReplies>>
      >`array_to_json(array(select row_to_json(held_replies) from ${held}))`,
    })
    .from(messagingConversations)
    .where(and(eq(messagingConversations.id, conversationId), visibleConversations(db, identity)));
  if (!conversation) throw new AccessDeniedError();
  const { needsMentionMessageIds } = conversation;
  const executionLimits = conversation.held.length
    ? executionWarnings(identity, conversation.held)
    : undefined;
  const opened = new Set([conversationId]);
  const rows = await db
    .select()
    .from(agentSessions)
    .where(
      and(
        ownedBy(agentSessions, identity),
        or(
          eq(agentSessions.originConversationId, conversationId),
          eq(agentSessions.destinationConversationId, conversationId),
        ),
      ),
    )
    .orderBy(desc(agentSessions.updatedAt), desc(agentSessions.id));
  const ids = rows.map((session) => session.id);
  const requests = await queryConversationRequests(db, identity, conversationId);
  const presence = () => conversationPresence(db, identity, conversationId);
  if (!ids.length)
    return {
      conversationId,
      needsMentionMessageIds,
      executionLimits,
      sessions: [],
      turns: [],
      items: [],
      requests,
      presence: await presence(),
    };
  const items = await db
    .select()
    .from(agentWorkItems)
    .where(
      and(inArray(agentWorkItems.sessionId, ids), inArray(agentWorkItems.status, openStatuses)),
    )
    .orderBy(asc(agentWorkItems.createdAt), asc(agentWorkItems.id));
  const turns = await db
    .select(turnColumns)
    .from(agentTurns)
    .where(
      and(
        inArray(agentTurns.sessionId, ids),
        or(
          inArray(agentTurns.status, [...liveTurnStatuses, "needs_attention"]),
          inArray(
            agentTurns.id,
            db
              .select({ id: agentTurns.id })
              .from(agentTurns)
              .where(
                and(
                  inArray(agentTurns.sessionId, ids),
                  not(inArray(agentTurns.status, [...liveTurnStatuses, "needs_attention"])),
                ),
              )
              .orderBy(desc(agentTurns.createdAt), desc(agentTurns.id))
              .limit(conversationTurnLimit),
          ),
        ),
      ),
    )
    .orderBy(desc(agentTurns.createdAt), desc(agentTurns.id));
  const sessions = new Map(rows.map((session) => [session.id, session]));
  const inputs = await turnInputs(
    db,
    turns.map((turn) => turn.id),
  );
  const visible = await sourceFacts(db, identity, rows, [...items, ...inputs], opened);
  return {
    conversationId,
    needsMentionMessageIds,
    executionLimits,
    sessions: rows.map((session) => sessionView(session, visible(session))),
    turns: await turnViews(ctx, identity, turns, sessions, visible, inputs),
    items: items
      .filter((item) => visible(sessions.get(item.sessionId)!) && visible.canRead(item))
      .map((item) => itemView(item, true)),
    requests,
    presence: await presence(),
  };
}

export async function ownerTurn(ctx: RepositoryContext, identity: SessionIdentity, turnId: string) {
  const [turn] = await ctx.db
    .select(turnColumns)
    .from(agentTurns)
    .where(and(eq(agentTurns.id, turnId), ownedBy(agentTurns, identity)));
  if (!turn) throw new AccessDeniedError();
  const sessions = await sessionsOf(ctx.db, [turn.sessionId]);
  const [view] = await turnViews(ctx, identity, [turn], sessions);
  return view!;
}

export async function ownerItem(db: DatabaseExecutor, identity: SessionIdentity, item: ItemRow) {
  const sessions = await sessionsOf(db, [item.sessionId]);
  const visible = await sourceFacts(db, identity, [...sessions.values()], [item]);
  return itemView(item, visible(sessions.get(item.sessionId)!) && visible.canRead(item));
}
