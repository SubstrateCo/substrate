import {
  blockingRequestTimeoutMs,
  liveTurnStatuses,
  requestMachine,
  type AgentRequestDelivery,
  type AgentRequestOpened,
  type AgentRequestPayload,
  type OpenRequestKind,
} from "@substrate/contracts/agent-work";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { type DeviceIdentity, type ResolvedDeviceIdentity } from "../../../core/session/device";
import { AccessDeniedError, ConflictError } from "../../../errors";
import { homedAgentIds } from "../device/device";
import { requireDeviceTurn } from "../host/held-turn";
import { inStates } from "../machine-sql";
import { requirePlace } from "../place";
import { agentSessions } from "../queue/sessions.schema";
import { runWorkflow, step, failWork, type WorkFailure } from "../workflow";
import { agentRequests } from "./requests.schema";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { Effect } from "effect";

export interface OpenRequestInput {
  turnId: string;
  epoch: number;
  kind: OpenRequestKind;
  mode: "blocking";
  nativeRequestId: string;
  anchorMessageId?: string;
  conversationId?: string;
  threadId?: string;
  payload: AgentRequestPayload;
}

function deviceRequests(db: DatabaseExecutor, identity: DeviceIdentity, deviceId: string) {
  return and(
    eq(agentRequests.ownerUserId, identity.userId),
    eq(agentRequests.organizationId, identity.organizationId),
    inArray(agentRequests.userAgentId, homedAgentIds(db, identity, deviceId)),
  );
}

const openRequestForDeviceEffect = Effect.fn("openRequestForDeviceEffect")(function* (
  tx: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  input: OpenRequestInput,
): Effect.fn.Return<AgentRequestOpened, WorkFailure> {
  const turn = yield* step(() => requireDeviceTurn(tx, identity, input.turnId));
  const turnActive = liveTurnStatuses.includes(turn.status) && turn.status !== "stopping";
  const leaseValid =
    turn.leaseDeviceId === identity.deviceId &&
    turn.leaseExpiresAt !== null &&
    turn.leaseExpiresAt > new Date();
  if (!turnActive || !leaseValid)
    return yield* failWork(new ConflictError("This device no longer runs this turn."));
  const [session] = yield* step(() =>
    tx
      .select({ key: agentSessions.key })
      .from(agentSessions)
      .where(eq(agentSessions.id, turn.sessionId)),
  );
  const place = yield* step(() => requirePlace(tx, identity, input));
  const [created] = yield* step(() =>
    tx
      .insert(agentRequests)
      .values({
        organizationId: identity.organizationId,
        userAgentId: turn.userAgentId,
        ownerUserId: identity.userId,
        agentActorEntityId: turn.agentActorEntityId,
        sessionKey: session!.key,
        turnId: input.turnId,
        kind: input.kind,
        mode: input.mode,
        nativeRequestId: input.nativeRequestId,
        ...place,
        payload: input.payload,
        expiresAt: sql`now() + make_interval(secs => ${blockingRequestTimeoutMs / 1000})`,
      })
      .onConflictDoNothing()
      .returning({ id: agentRequests.id, status: agentRequests.status }),
  );
  if (created) {
    effectsFor(tx).hint({
      audience: realtimeKeys.user(identity.userId),
      domain: "agent-work",
      workOrganizationId: identity.organizationId,
    });
    return created;
  }
  const [existing] = yield* step(() =>
    tx
      .select({ id: agentRequests.id, status: agentRequests.status })
      .from(agentRequests)
      .where(
        and(
          eq(agentRequests.userAgentId, turn.userAgentId),
          eq(agentRequests.turnId, input.turnId),
          eq(agentRequests.nativeRequestId, input.nativeRequestId),
        ),
      ),
  );
  if (!existing) return yield* failWork(new AccessDeniedError());
  return existing;
});

export function openRequestForDevice(...args: Parameters<typeof openRequestForDeviceEffect>) {
  return runWorkflow(openRequestForDeviceEffect(...args));
}

const closable = {
  delivered: ["deliver"],
  cancelled: ["cancel"],
  expired: ["expire"],
  orphaned: ["orphan", "undeliver"],
} as const satisfies Record<string, readonly (keyof typeof requestMachine.events)[]>;

const closeRequestForDeviceEffect = Effect.fn("closeRequestForDeviceEffect")(function* (
  tx: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  requestId: string,
  status: keyof typeof closable,
) {
  const device = { id: identity.deviceId };
  const [request] = yield* step(() =>
    tx
      .select({ id: agentRequests.id })
      .from(agentRequests)
      .where(and(eq(agentRequests.id, requestId), deviceRequests(tx, identity, device.id))),
  );
  if (!request) return yield* failWork(new AccessDeniedError());
  const events: readonly (keyof typeof requestMachine.events)[] = closable[status];
  for (const event of events) {
    const to = requestMachine.events[event].to;
    const changed = yield* step(() =>
      tx
        .update(agentRequests)
        .set(
          to === "delivered"
            ? { status: to, deliveredAt: sql`now()` }
            : { status: to, resolvedAt: sql`coalesce(${agentRequests.resolvedAt}, now())` },
        )
        .where(
          and(
            eq(agentRequests.id, requestId),
            eq(agentRequests.mode, "blocking"),
            inStates(agentRequests.status, requestMachine.from(event)),
          ),
        )
        .returning({ id: agentRequests.id }),
    );
    if (changed.length) {
      effectsFor(tx).hint({
        audience: realtimeKeys.user(identity.userId),
        domain: "agent-work",
        workOrganizationId: identity.organizationId,
      });
      return { changed: true };
    }
  }
  return { changed: false };
});

export function closeRequestForDevice(...args: Parameters<typeof closeRequestForDeviceEffect>) {
  return runWorkflow(closeRequestForDeviceEffect(...args));
}

const requestAnswersForDeviceEffect = Effect.fn("requestAnswersForDeviceEffect")(function* (
  tx: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
): Effect.fn.Return<AgentRequestDelivery[], WorkFailure> {
  const device = { id: identity.deviceId };
  const rows = yield* step(() =>
    tx
      .select({
        requestId: agentRequests.id,
        userAgentId: agentRequests.userAgentId,
        turnId: agentRequests.turnId,
        nativeRequestId: agentRequests.nativeRequestId,
        response: agentRequests.response,
      })
      .from(agentRequests)
      .where(
        and(
          deviceRequests(tx, identity, device.id),
          eq(agentRequests.mode, "blocking"),
          eq(agentRequests.status, "resolved"),
          isNull(agentRequests.deliveredAt),
        ),
      )
      .orderBy(asc(agentRequests.resolvedAt), asc(agentRequests.id)),
  );
  return rows.flatMap(({ response, nativeRequestId, turnId, ...row }) =>
    response && nativeRequestId && turnId ? [{ ...row, turnId, nativeRequestId, response }] : [],
  );
});

export function requestAnswersForDevice(...args: Parameters<typeof requestAnswersForDeviceEffect>) {
  return runWorkflow(requestAnswersForDeviceEffect(...args));
}

const requestStatusForDeviceEffect = Effect.fn("requestStatusForDeviceEffect")(function* (
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  requestId: string,
) {
  const [request] = yield* step(() =>
    db
      .select({ status: agentRequests.status, outcome: agentRequests.outcome })
      .from(agentRequests)
      .where(and(eq(agentRequests.id, requestId), deviceRequests(db, identity, identity.deviceId))),
  );
  if (!request) return yield* failWork(new AccessDeniedError());
  return { status: request.status, outcome: request.outcome ?? null };
});

export function requestStatusForDevice(...args: Parameters<typeof requestStatusForDeviceEffect>) {
  return runWorkflow(requestStatusForDeviceEffect(...args));
}
