import type {
  MeetingRing,
  meetingRingCreateInput,
  meetingCallInput,
  meetingRingRespondInput,
} from "@substrate/contracts/meetings";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { claimRequest, requestFingerprint, saveRequestResult } from "../../../core/requests/once";
import type { SessionIdentity } from "../../../core/session/identity";
import type { ResolvedWorkspace } from "../../../core/session/workspace";
import { AccessDeniedError, ConflictError } from "../../../errors";
import {
  meetingMembers,
  meetingSession,
  resolvedMeetingSession,
  type MeetingSession,
} from "../access";
import { claimCall, meetingHeartbeatLifetimeMs } from "../repository";
import { meetingCalls, meetingEndpoints } from "../schema";
import { meetingRings } from "./rings.schema";
import { and, eq, gt, notInArray } from "drizzle-orm";
import { z } from "zod";

const meetingRingLifetimeMs =
  process.env.NODE_ENV === "test" && process.env.SUBSTRATE_E2E_MEETING_RING_LIFETIME_MS
    ? Number(process.env.SUBSTRATE_E2E_MEETING_RING_LIFETIME_MS)
    : 30_000;
type Ring = typeof meetingRings.$inferSelect;
export async function ringMeetingMembers(
  db: DatabaseExecutor,
  call: typeof meetingCalls.$inferSelect,
  endpoint: typeof meetingEndpoints.$inferSelect,
  members: Awaited<ReturnType<typeof meetingMembers>>,
) {
  const targets = members.filter((member) => member.actorId !== endpoint.actorEntityId);
  if (!targets.length) return;
  const rings = await db
    .insert(meetingRings)
    .values(
      targets.map((target) => ({
        organizationId: call.organizationId,
        callId: call.id,
        callerEndpointId: endpoint.id,
        callerOrganizationId: endpoint.actorOrganizationId,
        callerActorEntityId: endpoint.actorEntityId,
        targetOrganizationId: target.organizationId,
        targetActorEntityId: target.actorId,
        expiresAt: new Date(Date.now() + meetingRingLifetimeMs),
      })),
    )
    .onConflictDoNothing()
    .returning();
  for (const ring of rings) hintRing(db, ring);
}
function hintRing(db: DatabaseExecutor, ring: Ring) {
  for (const audience of [
    realtimeKeys.actor(ring.targetOrganizationId, ring.targetActorEntityId),
    realtimeKeys.actor(ring.callerOrganizationId, ring.callerActorEntityId),
  ])
    effectsFor(db).hint({ audience, domain: "meetings" });
}
type RingContext = {
  call: typeof meetingCalls.$inferSelect;
  members: Awaited<ReturnType<typeof meetingMembers>>;
  endpoints: (typeof meetingEndpoints.$inferSelect)[];
};
type PreloadedRingContext = Omit<RingContext, "members"> & { members?: RingContext["members"] };
type RingMembers = Pick<RingContext, "call" | "members">;

async function ringContext(db: DatabaseExecutor, ring: Ring, preloaded?: PreloadedRingContext) {
  const call =
    preloaded?.call ??
    (await db.select().from(meetingCalls).where(eq(meetingCalls.id, ring.callId)))[0];
  const members =
    preloaded?.members ??
    (call?.conversationId
      ? await meetingMembers(db, call.conversationId, { callId: ring.callId })
      : []);
  const endpoints =
    preloaded?.endpoints ??
    (await db.select().from(meetingEndpoints).where(eq(meetingEndpoints.callId, ring.callId)));
  const caller = endpoints.find((e) => e.id === ring.callerEndpointId);
  const now = Date.now();
  const active =
    !!call &&
    !call.endedAt &&
    !!caller &&
    !caller.endedAt &&
    caller.heartbeatAt.getTime() > now - meetingHeartbeatLifetimeMs &&
    !endpoints.some(
      (e) =>
        e.actorEntityId === ring.targetActorEntityId &&
        (e.removed || (!e.endedAt && e.heartbeatAt.getTime() > now - meetingHeartbeatLifetimeMs)),
    ) &&
    members.some((m) => m.actorId === call.hostActorEntityId) &&
    members.some((m) => m.actorId === ring.callerActorEntityId) &&
    members.some((m) => m.actorId === ring.targetActorEntityId);
  return { call, members, active };
}

async function ringResolution(db: DatabaseExecutor, ring: Ring, context?: PreloadedRingContext) {
  const active =
    ring.expiresAt.getTime() > Date.now() ? (await ringContext(db, ring, context)).active : false;
  if (ring.expiresAt.getTime() <= Date.now()) return "expired" as const;
  if (!active) return "cancelled" as const;
}

export async function needsRingReconciliation(db: DatabaseExecutor, context: RingContext) {
  const rings = await db
    .select()
    .from(meetingRings)
    .where(and(eq(meetingRings.callId, context.call.id), eq(meetingRings.state, "pending")));
  for (const ring of rings) if (await ringResolution(db, ring, context)) return true;
  return false;
}

async function reconcileRing(db: DatabaseExecutor, ring: Ring, context?: PreloadedRingContext) {
  if (ring.state !== "pending") return ring;
  const state = await ringResolution(db, ring, context);
  if (!state) return ring;
  const [updated] = await db
    .update(meetingRings)
    .set({ state, resolvedAt: new Date() })
    .where(and(eq(meetingRings.id, ring.id), eq(meetingRings.state, "pending")))
    .returning();
  if (updated) {
    hintRing(db, updated);
    return updated;
  }
  const [current] = await db.select().from(meetingRings).where(eq(meetingRings.id, ring.id));
  return current ?? ring;
}

async function loadRingContext(
  db: DatabaseExecutor,
  callId: string,
): Promise<RingContext | undefined> {
  const [call] = await db.select().from(meetingCalls).where(eq(meetingCalls.id, callId));
  if (!call) return undefined;
  const members = call.conversationId
    ? await meetingMembers(db, call.conversationId, { callId })
    : [];
  const endpoints = await db
    .select()
    .from(meetingEndpoints)
    .where(eq(meetingEndpoints.callId, callId));
  return { call, members, endpoints };
}

export async function hasAnyPendingMeetingRings(
  db: DatabaseExecutor,
  excludeCallIds?: ReadonlySet<string>,
) {
  const excluded = excludeCallIds?.size ? [...excludeCallIds] : undefined;
  const [ring] = await db
    .select({ id: meetingRings.id })
    .from(meetingRings)
    .where(
      and(
        eq(meetingRings.state, "pending"),
        excluded ? notInArray(meetingRings.callId, excluded) : undefined,
      ),
    )
    .limit(1);
  return Boolean(ring);
}

/** Safe to call after caller retirement, call end, or access reconciliation, in that transaction. */
export async function reconcileMeetingRings(
  db: DatabaseExecutor,
  callId?: string,
  context?: PreloadedRingContext,
  excludeCallIds?: ReadonlySet<string>,
) {
  const excluded = !callId && excludeCallIds?.size ? [...excludeCallIds] : undefined;
  const rings = await db
    .select()
    .from(meetingRings)
    .where(
      and(
        eq(meetingRings.state, "pending"),
        callId ? eq(meetingRings.callId, callId) : undefined,
        excluded ? notInArray(meetingRings.callId, excluded) : undefined,
      ),
    );
  const byCall = context?.members ? undefined : new Map<string, PreloadedRingContext | undefined>();
  if (context && !context.members && rings.length) {
    const active = rings.some((ring) => ring.expiresAt.getTime() > Date.now());
    const members =
      active && context.call.conversationId
        ? await meetingMembers(db, context.call.conversationId, {
            actorIds: [
              ...new Set(rings.flatMap((r) => [r.callerActorEntityId, r.targetActorEntityId])),
            ],
            callId: context.call.id,
          })
        : undefined;
    const loaded: PreloadedRingContext = members ? { ...context, members } : context;
    for (const ring of rings) await reconcileRing(db, ring, loaded);
    return;
  }
  for (const ring of rings) {
    let loaded = context;
    if (!loaded && byCall && ring.expiresAt.getTime() > Date.now()) {
      if (!byCall.has(ring.callId)) byCall.set(ring.callId, await loadRingContext(db, ring.callId));
      loaded = byCall.get(ring.callId);
    }
    await reconcileRing(db, ring, loaded);
  }
}

export async function hasPendingMeetingRings(
  db: DatabaseExecutor,
  organizationId: string,
  actorEntityId: string,
) {
  const [ring] = await db
    .select({ id: meetingRings.id })
    .from(meetingRings)
    .where(
      and(
        eq(meetingRings.targetOrganizationId, organizationId),
        eq(meetingRings.targetActorEntityId, actorEntityId),
        eq(meetingRings.state, "pending"),
      ),
    )
    .limit(1);
  return Boolean(ring);
}

export function createMeetingRingRepository(db: DatabaseExecutor, identity: SessionIdentity) {
  return meetingRingRepository(db, identity, meetingSession(db, identity));
}

export function createResolvedMeetingRingRepository(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  resolved: ResolvedWorkspace,
) {
  return meetingRingRepository(db, identity, resolvedMeetingSession(db, identity, resolved));
}

function meetingRingRepository(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  session: MeetingSession,
) {
  const { run, workspace } = session;
  async function actor(tx: DatabaseExecutor) {
    return (await workspace(tx)).context.scope.actorEntityId;
  }
  function presentRing(
    ring: Ring,
    call: typeof meetingCalls.$inferSelect,
    members: RingContext["members"],
    actorId: string,
  ): MeetingRing {
    const member = members.find(
      (m) => m.actorId === actorId && m.organizationId === identity.organizationId,
    );
    const caller = members.find((m) => m.actorId === ring.callerActorEntityId);
    if (!call.conversationId || !member || !caller) throw new AccessDeniedError();
    return {
      id: ring.id,
      conversationId: call.conversationId,
      threadId: call.scopeThreadId ?? undefined,
      callId: call.id,
      callerActorId: ring.callerActorEntityId,
      targetActorId: ring.targetActorEntityId,
      callerDisplayName: caller.displayName,
      state: ring.state,
      createdAt: ring.createdAt.toISOString(),
      expiresAt: ring.expiresAt.toISOString(),
    };
  }
  async function visible(tx: DatabaseExecutor, ring: Ring, actorId: string): Promise<MeetingRing> {
    return (await visibleRings(tx, [ring], actorId))[0]!;
  }
  async function visibleRings(
    tx: DatabaseExecutor,
    rings: Ring[],
    actorId: string,
    preloaded?: Map<string, RingMembers>,
  ): Promise<MeetingRing[]> {
    const contexts = new Map<string, RingMembers>(preloaded);
    for (const callId of new Set(rings.map((ring) => ring.callId))) {
      if (contexts.has(callId)) continue;
      const [call] = await tx.select().from(meetingCalls).where(eq(meetingCalls.id, callId));
      if (!call?.conversationId) throw new AccessDeniedError();
      contexts.set(callId, {
        call,
        members: await meetingMembers(tx, call.conversationId, {
          actorIds: [actorId],
          callId,
        }),
      });
    }
    return rings.map((ring) => {
      const { call, members } = contexts.get(ring.callId)!;
      return presentRing(ring, call, members, actorId);
    });
  }
  async function owned(
    tx: DatabaseExecutor,
    ringId: string,
    actorId: string,
    side: "caller" | "target",
  ) {
    const [ring] = await tx
      .select()
      .from(meetingRings)
      .where(
        and(
          eq(meetingRings.id, ringId),
          eq(
            side === "caller" ? meetingRings.callerActorEntityId : meetingRings.targetActorEntityId,
            actorId,
          ),
          eq(
            side === "caller"
              ? meetingRings.callerOrganizationId
              : meetingRings.targetOrganizationId,
            identity.organizationId,
          ),
        ),
      );
    if (!ring) throw new AccessDeniedError();
    return ring;
  }
  return {
    create(input: z.output<typeof meetingRingCreateInput>) {
      return run(async (tx) => {
        const actorId = await actor(tx);
        const [candidate] = await tx
          .select()
          .from(meetingCalls)
          .where(
            and(
              eq(meetingCalls.id, input.callId),
              eq(meetingCalls.conversationId, input.conversationId),
            ),
          );
        if (!candidate?.conversationId) throw new AccessDeniedError();
        const call = await claimCall(tx, candidate);
        if (!call.conversationId) throw new AccessDeniedError();
        const members = await meetingMembers(tx, call.conversationId, {
          actorIds: [actorId, input.targetActorId],
        });
        const caller = members.find(
          (m) => m.actorId === actorId && m.organizationId === identity.organizationId,
        );
        const target = members.find((m) => m.actorId === input.targetActorId);
        if (!caller || !target || target.actorId === actorId) throw new AccessDeniedError();
        const key = {
          organizationId: identity.organizationId,
          actorEntityId: actorId,
          operation: "meetings.ring",
          requestId: input.requestId,
        };
        const previous = await claimRequest(tx, key, requestFingerprint(input));
        if (previous) {
          const id = z.object({ ringId: z.uuid() }).parse(previous.result).ringId;
          return visible(
            tx,
            await reconcileRing(tx, await owned(tx, id, actorId, "caller")),
            actorId,
          );
        }
        if (call.endedAt) throw new ConflictError("This meeting has ended.");
        const endpoints = await tx
          .select()
          .from(meetingEndpoints)
          .where(eq(meetingEndpoints.callId, call.id));
        const endpoint = endpoints.find(
          (e) =>
            e.id === input.participantId &&
            e.actorEntityId === actorId &&
            !e.endedAt &&
            e.heartbeatAt.getTime() > Date.now() - meetingHeartbeatLifetimeMs,
        );
        if (!endpoint) throw new AccessDeniedError();
        if (
          endpoints.some(
            (e) =>
              e.actorEntityId === target.actorId &&
              (e.removed ||
                (!e.endedAt && e.heartbeatAt.getTime() > Date.now() - meetingHeartbeatLifetimeMs)),
          )
        )
          throw new ConflictError("This participant cannot be rung in this meeting.");
        await reconcileMeetingRings(tx, call.id, { call, endpoints });
        const [inserted] = await tx
          .insert(meetingRings)
          .values({
            organizationId: call.organizationId,
            callId: call.id,
            callerEndpointId: endpoint.id,
            callerOrganizationId: caller.organizationId,
            callerActorEntityId: actorId,
            targetOrganizationId: target.organizationId,
            targetActorEntityId: target.actorId,
            expiresAt: new Date(Date.now() + meetingRingLifetimeMs),
          })
          .onConflictDoNothing()
          .returning();
        const ring =
          inserted ??
          (
            await tx
              .select()
              .from(meetingRings)
              .where(
                and(
                  eq(meetingRings.callId, call.id),
                  eq(meetingRings.callerActorEntityId, actorId),
                  eq(meetingRings.targetActorEntityId, target.actorId),
                  eq(meetingRings.state, "pending"),
                ),
              )
          )[0];
        if (!ring) throw new ConflictError("The ring changed. Try again.");
        if (inserted) hintRing(tx, inserted);
        await saveRequestResult(tx, key, { ringId: ring.id });
        return visible(tx, ring, actorId);
      });
    },
    inbox() {
      return run(async (tx) => {
        const actorId = await actor(tx);
        const rings = await tx
          .select()
          .from(meetingRings)
          .where(
            and(
              eq(meetingRings.targetOrganizationId, identity.organizationId),
              eq(meetingRings.targetActorEntityId, actorId),
              eq(meetingRings.state, "pending"),
            ),
          );
        if (!rings.length) return { rings: [] };
        const byCall = new Map<string, RingContext | undefined>();
        const visibleByCall = new Map<string, RingMembers>();
        const result: Ring[] = [];
        for (const ring of rings) {
          let context: RingContext | undefined;
          if (ring.expiresAt.getTime() > Date.now()) {
            if (!byCall.has(ring.callId))
              byCall.set(ring.callId, await loadRingContext(tx, ring.callId));
            context = byCall.get(ring.callId);
          }
          const current = await reconcileRing(tx, ring, context);
          if (current.state === "pending") {
            if (context) visibleByCall.set(ring.callId, context);
            result.push(current);
          }
        }
        return { rings: await visibleRings(tx, result, actorId, visibleByCall) };
      });
    },
    list(input: z.output<typeof meetingCallInput>) {
      return run(async (tx) => {
        const actorId = await actor(tx);
        const [call] = await tx
          .select()
          .from(meetingCalls)
          .where(
            and(
              eq(meetingCalls.id, input.callId),
              eq(meetingCalls.conversationId, input.conversationId),
            ),
          );
        const members = call?.conversationId
          ? await meetingMembers(tx, call.conversationId, { actorIds: [actorId], callId: call.id })
          : [];
        if (!call?.conversationId || !members.some((m) => m.actorId === actorId))
          throw new AccessDeniedError();
        const rings = await tx
          .select()
          .from(meetingRings)
          .where(
            and(eq(meetingRings.callId, call.id), eq(meetingRings.callerActorEntityId, actorId)),
          );
        const endpoints = rings.some(
          (ring) => ring.state === "pending" && ring.expiresAt.getTime() > Date.now(),
        )
          ? await tx.select().from(meetingEndpoints).where(eq(meetingEndpoints.callId, call.id))
          : undefined;
        const context = endpoints ? { call, members, endpoints } : undefined;
        const result: Ring[] = [];
        for (const ring of rings) result.push(await reconcileRing(tx, ring, context));
        return { rings: await visibleRings(tx, result, actorId) };
      });
    },
    respond(input: z.output<typeof meetingRingRespondInput>) {
      return run(async (tx) => {
        const actorId = await actor(tx);
        const ring = await owned(tx, input.ringId, actorId, "target");
        const [candidate] = await tx
          .select()
          .from(meetingCalls)
          .where(eq(meetingCalls.id, ring.callId));
        if (!candidate) throw new AccessDeniedError();
        const call = await claimCall(tx, candidate);
        const currentRing = await owned(tx, input.ringId, actorId, "target");
        const members = call.conversationId
          ? await meetingMembers(tx, call.conversationId, {
              actorIds: [actorId, currentRing.callerActorEntityId],
              callId: call.id,
            })
          : [];
        const endpoints =
          currentRing.state === "pending" && currentRing.expiresAt.getTime() > Date.now()
            ? await tx.select().from(meetingEndpoints).where(eq(meetingEndpoints.callId, call.id))
            : [];
        const current = await reconcileRing(tx, currentRing, { call, members, endpoints });
        const presented = presentRing(current, call, members, actorId);
        if (current.state === input.response) return presented;
        if (current.state !== "pending") throw new ConflictError("This ring is no longer pending.");
        const [updated] = await tx
          .update(meetingRings)
          .set({ state: input.response, resolvedAt: new Date() })
          .where(
            and(
              eq(meetingRings.id, ring.id),
              eq(meetingRings.state, "pending"),
              gt(meetingRings.expiresAt, new Date()),
            ),
          )
          .returning();
        if (!updated) throw new ConflictError("This ring is no longer pending.");
        hintRing(tx, updated);
        return { ...presented, state: updated.state };
      });
    },
    cancel(input: { ringId: string }) {
      return run(async (tx) => {
        const actorId = await actor(tx);
        const ring = await owned(tx, input.ringId, actorId, "caller");
        const current = await reconcileRing(tx, ring);
        if (current.state === "pending") {
          const [updated] = await tx
            .update(meetingRings)
            .set({ state: "cancelled", resolvedAt: new Date() })
            .where(and(eq(meetingRings.id, ring.id), eq(meetingRings.state, "pending")))
            .returning();
          if (updated) hintRing(tx, updated);
        }
        return { ringId: ring.id };
      });
    },
  };
}
