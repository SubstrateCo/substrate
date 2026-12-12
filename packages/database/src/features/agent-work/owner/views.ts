import { earliestRefresh, liveTurnStatuses, wakeReason } from "@substrate/contracts/agent-work";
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
import { entityReaders } from "../../../core/permissions/visibility";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { visibleConversations } from "../../messaging/access";
import { messagingMessages, messagingConversations } from "../../messaging/schema";
import { attentionHold } from "../admission/activity";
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
import { activitySubjects, queueBlocker } from "./activity-context";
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

function placeConversation(session: SessionRow) {
  return session.kind === "routine"
    ? session.destinationConversationId
    : (session.originConversationId ?? session.destinationConversationId);
}

/**
 * Whether each session's place is visible. `conversations` holds every conversation found
 * visible, including `known`, for later checks in the same request.
 */
export async function sessionVisibility(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  sessions: SessionRow[],
  known?: ReadonlySet<string>,
) {
  const visible: ReadonlySet<string> = await visibleAmong(
    db,
    identity,
    sessions.map(placeConversation),
    known,
  );
  // Access to the private result DM alone does not grant access to the task.
  const taskSessions = sessions.flatMap((session) => (session.kind === "task" ? [session.id] : []));
  const visibleTasks = new Set<string>();
  if (taskSessions.length) {
    const readable = await db
      .select({ id: agentSessions.id })
      .from(agentSessions)
      .innerJoin(
        actors,
        and(eq(actors.organizationId, identity.organizationId), eq(actors.userId, identity.userId)),
      )
      .where(
        and(
          inArray(agentSessions.id, taskSessions),
          ownedBy(agentSessions, identity),
          sql`${actors.entityId} in (${entityReaders(identity.organizationId, sql`split_part(${agentSessions.key},':',2)::uuid`)})`,
        ),
      );
    for (const row of readable) visibleTasks.add(row.id);
  }
  return Object.assign(
    (session: SessionRow) => {
      if (session.kind === "task" && !visibleTasks.has(session.id)) return false;
      const conversationId = placeConversation(session);
      return conversationId === null || visible.has(conversationId);
    },
    { conversations: visible },
  );
}

type SessionVisibility = Awaited<ReturnType<typeof sessionVisibility>>;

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
    reason: item.reason,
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

async function turnViews(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  turns: TurnRow[],
  sessions: Map<string, SessionRow>,
  visible: SessionVisibility,
  knownItems?: Pick<ItemRow, "id" | "turnId" | "sourceRef">[],
  knownSources?: Awaited<ReturnType<typeof turnSourceMessages>>,
): Promise<AgentWorkTurnView[]> {
  if (!turns.length) return [];
  const ids = turns.map((turn) => turn.id);
  const items =
    knownItems ??
    (await ctx.db
      .select({
        id: agentWorkItems.id,
        turnId: agentWorkItems.turnId,
        sourceRef: agentWorkItems.sourceRef,
      })
      .from(agentWorkItems)
      .where(inArray(agentWorkItems.turnId, ids))
      .orderBy(asc(agentWorkItems.createdAt), asc(agentWorkItems.id)));
  const [outputs, sources, anchors] = await Promise.all([
    turnOutputs(ctx, identity, ids, visible.conversations),
    knownSources ?? turnSourceMessages(ctx.db, ids),
    turnRequestAnchors(ctx.db, ids),
  ]);
  return turns.map((turn) => {
    const session = sessions.get(turn.sessionId)!;
    const shown = visible(session);
    return {
      id: turn.id,
      sessionId: turn.sessionId,
      userAgentId: turn.userAgentId,
      sessionKind: session.kind,
      kind: turn.kind,
      status: turn.status,
      outcome: turn.outcome,
      attempt: turn.attempt,
      generation: turn.generation,
      handoff: turn.handoff,
      itemIds: items.filter((item) => item.turnId === turn.id).map((item) => item.id),
      wakeReasons: shown
        ? [
            ...new Set(
              items
                .filter(
                  (item) => item.turnId === turn.id && item.sourceRef.source !== "thread_context",
                )
                .map((item) => wakeReason(item.sourceRef)),
            ),
          ]
        : [],
      outputs: outputs.get(turn.id) ?? [],
      sourceMessages: shown ? (sources.get(turn.id) ?? []) : [],
      requestAnchors: shown ? (anchors.get(turn.id) ?? []) : [],
      resumesTurnId: turn.resumesTurnId,
      activity: shown ? turn.activity : null,
      error: shown ? turn.error : null,
      attentionReason: turn.attentionReason,
      interruption: turn.interruption,
      usage: turn.usage,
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
    .select()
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
          .select()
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
  const visible = await sessionVisibility(db, identity, [...sessions.values()]);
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
    if (item.source === "thread_context") continue;
    const items = groups.get(item.sessionId) ?? [];
    items.push(item);
    groups.set(item.sessionId, items);
  }
  const device = home[0] ?? null;
  const occupied = deviceTurns.filter((turn) => turn.leaseDeviceId === device?.id).length;
  const views = await turnViews(ctx, identity, turns, sessions, visible, turnItems, sources);
  const now = new Date();
  const queue = [...groups].map(([sessionId, items]) => {
    const session = sessions.get(sessionId)!;
    return {
      sessionId,
      subject: subjects[sessionId] ?? null,
      items: items.map((item) => itemView(item, visible(session))),
      ...queueBlocker({
        enabled: agent.enabled,
        device,
        session,
        items,
        live: deviceTurns.find((turn) => turn.sessionId === session.id),
        agentAtCapacity:
          deviceTurns.filter((turn) => turn.userAgentId === userAgentId).length >=
            agent.maxConcurrentTurns ||
          deviceTurns.some(
            (turn) =>
              turn.userAgentId === userAgentId && turn.executionSlot >= agent.maxConcurrentTurns,
          ),
        attention: current.find(
          (turn) => turn.sessionId === sessionId && turn.status === "needs_attention",
        ),
        occupied,
        now,
      }),
    };
  });
  return {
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
              Math.min(...groups.get(entry.sessionId)!.map((item) => item.availableAt.getTime())) -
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
              sql`newer.thread_id=${messagingMessages.threadId} and newer.deleted_at is null and (newer.created_at,newer.id)>(${messagingMessages.createdAt},${messagingMessages.id})`,
            ),
        ),
      ),
    )
    .orderBy(desc(messagingMessages.createdAt))
    .limit(20);
  const [conversation] = await db
    .select({ needsMentionMessageIds: sql<string[]>`to_json(array${prompts})` })
    .from(messagingConversations)
    .where(and(eq(messagingConversations.id, conversationId), visibleConversations(db, identity)));
  if (!conversation) throw new AccessDeniedError();
  const { needsMentionMessageIds } = conversation;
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
    .select()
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
  const visible = await sessionVisibility(db, identity, rows, opened);
  return {
    conversationId,
    needsMentionMessageIds,
    sessions: rows.map((session) => sessionView(session, visible(session))),
    turns: await turnViews(ctx, identity, turns, sessions, visible),
    items: items.map((item) => itemView(item, visible(sessions.get(item.sessionId)!))),
    requests,
    presence: await presence(),
  };
}

export async function ownerTurn(ctx: RepositoryContext, identity: SessionIdentity, turnId: string) {
  const [turn] = await ctx.db
    .select()
    .from(agentTurns)
    .where(and(eq(agentTurns.id, turnId), ownedBy(agentTurns, identity)));
  if (!turn) throw new AccessDeniedError();
  const sessions = await sessionsOf(ctx.db, [turn.sessionId]);
  const visible = await sessionVisibility(ctx.db, identity, [...sessions.values()]);
  const [view] = await turnViews(ctx, identity, [turn], sessions, visible);
  return view!;
}

export async function ownerItem(db: DatabaseExecutor, identity: SessionIdentity, item: ItemRow) {
  const sessions = await sessionsOf(db, [item.sessionId]);
  const visible = await sessionVisibility(db, identity, [...sessions.values()]);
  return itemView(item, visible(sessions.get(item.sessionId)!));
}
