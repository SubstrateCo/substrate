import {
  agentStatusState,
  liveTurnStatuses,
  type AgentStatusView,
  type AgentWorkPlace,
} from "@substrate/contracts/agent-work";

import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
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
  inArray,
  isNull,
  lte,
  max,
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

export function workPlace(
  session: Pick<
    typeof agentSessions.$inferSelect,
    "originConversationId" | "originThreadId" | "destinationConversationId" | "destinationThreadId"
  >,
  kind: "interactive" | "unattended",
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

export async function visibleAmong(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  conversationIds: (string | null)[],
) {
  const ids = [...new Set(conversationIds.filter((id): id is string => id !== null))];
  if (!ids.length) return new Set<string>();
  const rows = await db
    .select({ id: messagingConversations.id })
    .from(messagingConversations)
    .where(and(inArray(messagingConversations.id, ids), visibleConversations(db, identity)));
  return new Set(rows.map((row) => row.id));
}

export async function statusViews(
  db: DatabaseExecutor,
  identity: SessionIdentity,
): Promise<AgentStatusView[]> {
  const owned = <T extends typeof agentTurns | typeof agentWorkItems>(table: T) =>
    and(
      eq(table.ownerUserId, identity.userId),
      eq(table.organizationId, identity.organizationId),
      eq(table.userAgentId, userAgents.id),
    );
  const requests = db
    .select({
      userAgentId: agentRequests.userAgentId,
      count: sql<number>`count(*)`.mapWith(Number).as("open_request_count"),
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
      needsAttentionTurns: countMatching(
        db,
        agentTurns,
        and(owned(agentTurns), eq(agentTurns.status, "needs_attention")),
      ),
      pendingItems: countMatching(
        db,
        agentWorkItems,
        and(
          owned(agentWorkItems),
          inArray(agentWorkItems.status, claimableStatuses),
          inArray(agentWorkItems.source, startingSources),
          ne(agentWorkItems.source, "reflect"),
          // Scheduled wakes and subscription batches are queued work only when due.
          or(
            notInArray(agentWorkItems.source, ["self_wake", "subscription_event"]),
            lte(agentWorkItems.availableAt, new Date()),
          ),
        ),
      ),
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
      turn: agentTurns,
      session: agentSessions,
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
  const now = new Date().toISOString();
  return agents.map(
    ({ userAgentId, agent, device, openRequests, needsAttentionTurns, pendingItems }) => {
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
        updatedAt: rows.find((row) => row.userAgentId === userAgentId)?.at?.toISOString() ?? now,
        device: device?.id ? device : null,
      };
    },
  );
}
