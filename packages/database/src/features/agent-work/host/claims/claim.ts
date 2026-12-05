import {
  inboxLaneAgingMs,
  inboxLanes,
  subscriptionLimits,
  triggerRegistry,
} from "@substrate/contracts/agent-work";
import type { HostTurn } from "@substrate/contracts/agent-work/control";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { activeActorCondition } from "../../../../core/actors/access";
import { actors } from "../../../../core/actors/schema";
import { userAgents } from "../../../../core/actors/user-agents.schema";
import { effectsFor } from "../../../../core/effects";
import type { DatabaseExecutor } from "../../../../core/executor";
import type { ResolvedDeviceIdentity } from "../../../../core/session/device";
import { claimableStatuses, setItemStatus, startingSources, type ItemRow } from "../../queue/items";
import { folderKey, setSessionStatus, type SessionRow } from "../../queue/sessions";
import { agentSessions } from "../../queue/sessions.schema";
import { agentWorkItems } from "../../queue/work-items.schema";
import { runnableRoutine } from "../../routines/limits";
import { agentRoutines } from "../../routines/routines.schema";
import { subscriptionTurnsClaimed } from "../../subscriptions/budget";
import { agentSubscriptions } from "../../subscriptions/subscriptions.schema";
import { agentTurns } from "../../turns/turns.schema";
import { liveStatuses } from "../held-turn";
import { sweepExpiredLeases } from "../leases/lease";
import { leaseUntil } from "../leases/lease-time";
import { hostTurns } from "../views";
import { availableAgentSlots, availableDeviceSlots } from "./execution-slots";
import { and, eq, exists, inArray, isNull, lte, ne } from "drizzle-orm";

export const deviceTurnCap = 3;
const turnBatchLimit = 20;

export interface ClaimOptions {
  busySessionIds?: string[];
  deviceCap?: number;
  batchLimit?: number;
}

function effectiveLane(item: ItemRow, now: Date) {
  const lane = inboxLanes.indexOf(item.lane);
  if (item.lane !== "background") return lane;
  const waited = Math.max(0, now.getTime() - item.availableAt.getTime());
  return Math.max(0, lane - Math.floor(waited / inboxLaneAgingMs));
}

function itemOrder(a: ItemRow, b: ItemRow) {
  const front =
    Number(b.status === "confirmed_unconsumed") - Number(a.status === "confirmed_unconsumed");
  return (
    front ||
    a.availableAt.getTime() - b.availableAt.getTime() ||
    a.createdAt.getTime() - b.createdAt.getTime() ||
    a.id.localeCompare(b.id)
  );
}

function homedEnabledAgents(db: DatabaseExecutor, identity: ResolvedDeviceIdentity) {
  return db
    .select({ id: userAgents.id })
    .from(userAgents)
    .innerJoin(actors, eq(actors.userAgentId, userAgents.id))
    .where(
      and(
        eq(userAgents.userId, identity.userId),
        eq(userAgents.homeDeviceId, identity.deviceId),
        eq(userAgents.enabled, true),
        isNull(userAgents.deletedAt),
        eq(actors.organizationId, identity.organizationId),
        activeActorCondition(),
      ),
    );
}

async function adoptHomeless(db: DatabaseExecutor, identity: ResolvedDeviceIdentity, now: Date) {
  const adopted = await db
    .update(userAgents)
    .set({ homeDeviceId: identity.deviceId })
    .where(
      and(
        eq(userAgents.userId, identity.userId),
        eq(userAgents.organizationId, identity.organizationId),
        isNull(userAgents.homeDeviceId),
        isNull(userAgents.deletedAt),
        exists(
          db
            .select({ id: agentWorkItems.id })
            .from(agentWorkItems)
            .where(
              and(
                eq(agentWorkItems.userAgentId, userAgents.id),
                eq(agentWorkItems.organizationId, identity.organizationId),
                inArray(agentWorkItems.status, claimableStatuses),
                lte(agentWorkItems.availableAt, now),
              ),
            ),
        ),
      ),
    )
    .returning({ id: userAgents.id });
  if (adopted.length)
    effectsFor(db).hint({ audience: realtimeKeys.user(identity.userId), domain: "agents" });
}

export async function claimTurns(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  options: ClaimOptions = {},
  now = new Date(),
): Promise<HostTurn[]> {
  return hostTurns(db, await claimTurnIds(db, identity, options, now));
}

export async function claimTurnIds(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  options: ClaimOptions = {},
  now = new Date(),
): Promise<string[]> {
  const cap = options.deviceCap ?? deviceTurnCap;
  const limit = options.batchLimit ?? turnBatchLimit;
  await sweepExpiredLeases(db, now, { ownerUserId: identity.userId });
  await adoptHomeless(db, identity, now);
  const live = await db
    .select({
      sessionId: agentTurns.sessionId,
      leaseDeviceId: agentTurns.leaseDeviceId,
      organizationId: agentTurns.organizationId,
    })
    .from(agentTurns)
    .where(
      and(eq(agentTurns.ownerUserId, identity.userId), inArray(agentTurns.status, liveStatuses)),
    );
  const driven = live.filter((turn) => turn.leaseDeviceId === identity.deviceId);
  let free = cap - driven.length;
  if (free <= 0) return [];
  const busy = new Set([...live.map((turn) => turn.sessionId), ...(options.busySessionIds ?? [])]);
  const rows = await db
    .select({ item: agentWorkItems, session: agentSessions })
    .from(agentWorkItems)
    .innerJoin(agentSessions, eq(agentSessions.id, agentWorkItems.sessionId))
    .where(
      and(
        eq(agentWorkItems.organizationId, identity.organizationId),
        eq(agentWorkItems.ownerUserId, identity.userId),
        inArray(agentWorkItems.userAgentId, homedEnabledAgents(db, identity)),
        inArray(agentWorkItems.status, claimableStatuses),
        inArray(agentWorkItems.source, startingSources),
        lte(agentWorkItems.availableAt, now),
        ne(agentSessions.status, "closed"),
      ),
    )
    .for("update", { of: agentWorkItems, skipLocked: true });
  if (!rows.length) return [];
  const blocked = new Set(
    (
      await db
        .select({ sessionId: agentTurns.sessionId })
        .from(agentTurns)
        .innerJoin(agentSessions, eq(agentSessions.id, agentTurns.sessionId))
        .where(
          and(
            eq(agentTurns.status, "needs_attention"),
            ne(agentSessions.kind, "memory"),
            inArray(agentTurns.sessionId, [...new Set(rows.map((row) => row.session.id))]),
          ),
        )
    ).map((row) => row.sessionId),
  );
  const groups = new Map<string, { session: SessionRow; items: ItemRow[] }>();
  for (const row of rows) {
    if (blocked.has(row.session.id)) continue;
    const group = groups.get(row.session.id) ?? { session: row.session, items: [] };
    group.items.push(row.item);
    groups.set(row.session.id, group);
  }
  const ranked = [...groups.values()].map((group) => {
    group.items.sort(itemOrder);
    const best = group.items.reduce((a, b) =>
      (effectiveLane(a, now) - effectiveLane(b, now) || itemOrder(a, b)) <= 0 ? a : b,
    );
    return {
      ...group,
      best,
      lane: effectiveLane(best, now),
      rank: Number(group.session.kind === "memory"),
    };
  });
  ranked.sort(
    (a, b) =>
      Number(a.rank === 2) - Number(b.rank === 2) ||
      a.lane - b.lane ||
      a.rank - b.rank ||
      itemOrder(a.best, b.best),
  );
  const claimed: string[] = [];
  for (const group of ranked) {
    if (free <= 0) break;
    const folder = folderKey(group.session);
    if (busy.has(group.session.id)) continue;
    const rotation = group.items.find((item) => item.source === "epoch");
    const batch = rotation ? [rotation] : group.items.slice(0, limit);
    const interactive =
      group.session.kind !== "memory" &&
      !rotation &&
      batch.some((item) => triggerRegistry[item.source].turnMode === "interactive");
    if (
      group.session.kind === "subscription" &&
      !interactive &&
      (await subscriptionTurnsClaimed(db, group.session.userAgentId, now)) >=
        subscriptionLimits.dailyTurns
    )
      continue;
    const recovery = batch.find((item) => item.sourceRef.source === "recovery");
    const routineItem = batch.find((item) => item.sourceRef.source === "routine");
    const ref = routineItem?.sourceRef;
    const [runnable] =
      ref?.source === "routine"
        ? await db
            .select({ id: agentRoutines.id })
            .from(agentRoutines)
            .where(
              and(
                eq(agentRoutines.id, ref.routineId),
                eq(agentRoutines.userAgentId, group.session.userAgentId),
                eq(agentRoutines.revision, ref.revision),
                runnableRoutine(now),
              ),
            )
        : [];
    if (ref?.source === "routine" && !runnable) {
      await setItemStatus(
        db,
        batch.filter((item) => item.source === "routine").map((item) => item.id),
        "drop",
        { reason: "routine_ended" },
      );
      effectsFor(db).hint({ audience: realtimeKeys.user(identity.userId), domain: "agent-work" });
      continue;
    }
    let turn: { id: string } | undefined;
    for (const executionSlot of await availableAgentSlots(db, group.session.userAgentId)) {
      for (const deviceSlot of await availableDeviceSlots(db, identity.deviceId, cap)) {
        [turn] = await db
          .insert(agentTurns)
          .values({
            organizationId: group.session.organizationId,
            userAgentId: group.session.userAgentId,
            agentActorEntityId: group.session.agentActorEntityId,
            ownerUserId: group.session.ownerUserId,
            sessionId: group.session.id,
            folderKey: folder,
            executionSlot,
            deviceSlot,
            kind: interactive ? "interactive" : "unattended",
            handoff: Boolean(rotation),
            resetGeneration: group.session.resetGeneration,
            resumesTurnId:
              recovery?.sourceRef.source === "recovery" ? recovery.sourceRef.turnId : null,
            leaseDeviceId: identity.deviceId,
            leaseExpiresAt: leaseUntil(now),
            createdAt: now,
          })
          .onConflictDoNothing()
          .returning({ id: agentTurns.id });
        if (turn) break;
      }
      if (turn) break;
    }
    busy.add(group.session.id);
    if (!turn) continue;
    await setItemStatus(
      db,
      batch.map((item) => item.id),
      "submit",
      { turnId: turn.id, held: false },
    );
    await setSessionStatus(db, group.session.id, "work", now);
    const fired = batch.find((item) => item.sourceRef.source === "subscription_event")?.sourceRef;
    if (fired?.source === "subscription_event")
      await db
        .update(agentSubscriptions)
        .set({ lastFiredAt: now })
        .where(
          and(
            eq(agentSubscriptions.id, fired.subscriptionId),
            eq(agentSubscriptions.userAgentId, group.session.userAgentId),
          ),
        );
    free--;
    claimed.push(turn.id);
  }
  if (claimed.length)
    effectsFor(db).hint({ audience: realtimeKeys.user(identity.userId), domain: "agent-work" });
  return claimed;
}
