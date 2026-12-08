import {
  agentStatusState,
  earliestRefresh,
  liveTurnStatuses,
  type AgentStatusView,
  type AgentWorkPlace,
  type InboxSource,
} from "@substrate/contracts/agent-work";
import type { TurnKind } from "@substrate/contracts/harness-runtime";

import { actors } from "../../../core/actors/schema";
import { harnessAgent, userAgents } from "../../../core/actors/user-agents.schema";
import { deviceOnline } from "../../../core/devices/repository";
import { desktopDevices } from "../../../core/devices/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import { visibleConversations } from "../../messaging/access";
import { messagingConversations } from "../../messaging/schema";
import { claimableStatuses, startingSources } from "../queue/items";
import { agentSessions } from "../queue/sessions.schema";
import { agentWorkItems } from "../queue/work-items.schema";
import { answerableBy } from "../requests/request-views";
import { agentRequests } from "../requests/requests.schema";
import { agentTurns } from "../turns/turns.schema";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lte,
  max,
  min,
  ne,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";

function countMatching(
  db: DatabaseExecutor,
  table: typeof agentTurns | typeof agentWorkItems,
  where: SQL | undefined,
) {
  const query = db
    .select({ count: sql`count(*)` })
    .from(table)
    .where(where);
  return sql<number>`(${query})`.mapWith(Number);
}

/** Items that count as queued only once due. */
const dueGatedSources: InboxSource[] = ["self_wake", "subscription_event"];

/** Milliseconds from `now` until `at`, or null when there is no such time. */
const msUntil = (at: Date | null, now: Date) =>
  at ? Math.max(0, at.getTime() - now.getTime()) : null;

export function workPlace(
  session: Pick<
    typeof agentSessions.$inferSelect,
    "originConversationId" | "originThreadId" | "destinationConversationId" | "destinationThreadId"
  >,
  kind: TurnKind,
  visible: ReadonlySet<string>,
): AgentWorkPlace {
  const destination = session.destinationConversationId
    ? { conversationId: session.destinationConversationId, threadId: session.destinationThreadId }
    : null;
  const origin = session.originConversationId
    ? { conversationId: session.originConversationId, threadId: session.originThreadId }
    : null;
  const place = kind === "unattended" && destination ? destination : (origin ?? destination);
  return place && visible.has(place.conversationId) ? place : null;
}

/**
 * The conversations among `conversationIds` that the owner can open now. `known` names
 * conversations this request already found visible: they are not read again, and they are part
 * of the result.
 */
export async function visibleAmong(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  conversationIds: (string | null)[],
  known: ReadonlySet<string> = new Set(),
) {
  const ids = [
    ...new Set(conversationIds.filter((id): id is string => id !== null && !known.has(id))),
  ];
  if (!ids.length) return new Set(known);
  const rows = await db
    .select({ id: messagingConversations.id })
    .from(messagingConversations)
    .where(and(inArray(messagingConversations.id, ids), visibleConversations(db, identity)));
  return new Set([...known, ...rows.map((row) => row.id)]);
}

export async function statusViews(
  db: DatabaseExecutor,
  identity: SessionIdentity,
): Promise<AgentStatusView[]> {
  const now = new Date();
  const owned = <T extends typeof agentTurns | typeof agentWorkItems>(table: T) =>
    and(
      eq(table.ownerUserId, identity.userId),
      eq(table.organizationId, identity.organizationId),
      eq(table.userAgentId, userAgents.id),
    );
  const pending = and(
    owned(agentWorkItems),
    inArray(agentWorkItems.status, claimableStatuses),
    inArray(agentWorkItems.source, startingSources),
    ne(agentWorkItems.source, "reflect"),
  );
  const nextDue = db
    .select({ at: min(agentWorkItems.availableAt) })
    .from(agentWorkItems)
    .where(
      and(
        pending,
        inArray(agentWorkItems.source, dueGatedSources),
        gt(agentWorkItems.availableAt, now),
      ),
    );
  const requests = db
    .select({
      userAgentId: agentRequests.userAgentId,
      count: sql<number>`count(*)`.mapWith(Number).as("open_request_count"),
      expiresAt: min(agentRequests.expiresAt).as("open_request_expiry"),
    })
    .from(agentRequests)
    .where(
      and(
        eq(agentRequests.ownerUserId, identity.userId),
        eq(agentRequests.organizationId, identity.organizationId),
        answerableBy("answer"),
      ),
    )
    .groupBy(agentRequests.userAgentId)
    .as("open_requests");
  // Keep aggregates independent and scoped to each selected agent, without join fanout.
  const agents = await db
    .select({
      userAgentId: userAgents.id,
      agent: { actorId: actors.entityId, name: userAgents.name },
      device: { id: desktopDevices.id, name: desktopDevices.name, online: deviceOnline },
      openRequests: sql<number>`coalesce(${requests.count}, 0)`.mapWith(Number),
      requestExpiresAt: requests.expiresAt,
      needsAttentionTurns: countMatching(
        db,
        agentTurns,
        and(owned(agentTurns), eq(agentTurns.status, "needs_attention")),
      ),
      pendingItems: countMatching(
        db,
        agentWorkItems,
        and(
          pending,
          // Scheduled wakes and subscription batches are queued work only when due.
          or(
            notInArray(agentWorkItems.source, dueGatedSources),
            lte(agentWorkItems.availableAt, now),
          ),
        ),
      ),
      nextDueAt: sql<Date | null>`(${nextDue})`.mapWith(agentWorkItems.availableAt),
    })
    .from(userAgents)
    .innerJoin(
      actors,
      and(
        eq(actors.userAgentId, userAgents.id),
        eq(actors.organizationId, identity.organizationId),
      ),
    )
    .leftJoin(desktopDevices, eq(desktopDevices.id, userAgents.homeDeviceId))
    .leftJoin(requests, eq(requests.userAgentId, userAgents.id))
    .where(
      and(
        eq(userAgents.userId, identity.userId),
        eq(userAgents.organizationId, identity.organizationId),
        isNull(userAgents.deletedAt),
        // An external agent has no turns or queue: its settings show its connection instead.
        harnessAgent,
      ),
    )
    .orderBy(asc(userAgents.name), asc(userAgents.id));
  if (!agents.length) return [];
  const ids = agents.map((agent) => agent.userAgentId);
  // Concrete IDs let PostgreSQL use session-index statistics rather than an outer-row estimate.
  const updated = db
    .select({ userAgentId: agentSessions.userAgentId, at: max(agentSessions.updatedAt).as("at") })
    .from(agentSessions)
    .where(
      and(
        eq(agentSessions.ownerUserId, identity.userId),
        eq(agentSessions.organizationId, identity.organizationId),
        inArray(agentSessions.userAgentId, ids),
      ),
    )
    .groupBy(agentSessions.userAgentId)
    .as("updated_sessions");
  const rows = await db
    .select({
      userAgentId: updated.userAgentId,
      at: updated.at,
      turn: {
        userAgentId: agentTurns.userAgentId,
        kind: agentTurns.kind,
        activity: agentTurns.activity,
      },
      session: {
        kind: agentSessions.kind,
        originConversationId: agentSessions.originConversationId,
        originThreadId: agentSessions.originThreadId,
        destinationConversationId: agentSessions.destinationConversationId,
        destinationThreadId: agentSessions.destinationThreadId,
      },
    })
    .from(updated)
    .leftJoin(
      agentTurns,
      and(
        eq(agentTurns.userAgentId, updated.userAgentId),
        eq(agentTurns.ownerUserId, identity.userId),
        eq(agentTurns.organizationId, identity.organizationId),
        inArray(agentTurns.userAgentId, ids),
        inArray(agentTurns.status, [...liveTurnStatuses]),
      ),
    )
    .leftJoin(agentSessions, eq(agentSessions.id, agentTurns.sessionId))
    .orderBy(desc(agentTurns.createdAt));
  const live = rows.flatMap(({ turn, session }) => (turn && session ? [{ turn, session }] : []));
  const visible = await visibleAmong(
    db,
    identity,
    live.flatMap(({ session }) => [
      session.originConversationId,
      session.destinationConversationId,
    ]),
  );
  const fallbackUpdatedAt = now.toISOString();
  return agents.map(
    ({
      userAgentId,
      agent,
      device,
      openRequests,
      requestExpiresAt,
      needsAttentionTurns,
      pendingItems,
      nextDueAt,
    }) => {
      const turns = live.filter(
        ({ turn, session }) => turn.userAgentId === userAgentId && session.kind !== "memory",
      );
      const current = turns.at(0);
      const place = current ? workPlace(current.session, current.turn.kind, visible) : null;
      const hasPlace = Boolean(
        current?.session.originConversationId ?? current?.session.destinationConversationId,
      );
      return {
        userAgentId,
        agent,
        state: agentStatusState({
          openRequests,
          needsAttentionTurns,
          liveTurns: turns.length,
          pendingItems,
        }),
        queuedCount: pendingItems,
        liveConversationId: place?.conversationId ?? null,
        liveThreadId: place?.threadId ?? null,
        activity: current && (place || !hasPlace) ? current.turn.activity : null,
        updatedAt:
          rows.find((row) => row.userAgentId === userAgentId)?.at?.toISOString() ??
          fallbackUpdatedAt,
        device: device?.id ? device : null,
        refreshInMs: earliestRefresh([msUntil(nextDueAt, now), msUntil(requestExpiresAt, now)]),
      };
    },
  );
}
