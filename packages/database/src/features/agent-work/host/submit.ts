import { realtimeKeys } from "@substrate/contracts/realtime";

import { actors } from "../../../core/actors/schema";
import { harnessAgent, userAgents } from "../../../core/actors/user-agents.schema";
import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import type { ResolvedDeviceIdentity } from "../../../core/session/device";
import { AccessDeniedError } from "../../../errors";
import { admitEffect } from "../admission/admission";
import { homeDeviceOf } from "../device/home";
import { rerun } from "../owner/commands";
import { agentSessions } from "../queue/sessions.schema";
import { agentTurns } from "../turns/turns.schema";
import { failWork, runWorkflow, step } from "../workflow";
import { and, eq, isNull } from "drizzle-orm";
import { DateTime, Effect } from "effect";

export type ReflectInput = {
  userAgentId: string;
  through: string;
  capacityRestored?: { turnId: string; attempt: number };
};

const submitReflectEffect = Effect.fn("AgentWork.submitReflect")(function* (
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  input: ReflectInput,
  at?: Date,
) {
  const now = at ?? DateTime.toDateUtc(yield* DateTime.now);
  const [agent] = yield* step(() =>
    db
      .select({
        organizationId: actors.organizationId,
        userAgentId: userAgents.id,
        agentActorEntityId: actors.entityId,
        ownerUserId: userAgents.userId,
      })
      .from(userAgents)
      .innerJoin(
        actors,
        and(
          eq(actors.userAgentId, userAgents.id),
          eq(actors.organizationId, userAgents.organizationId),
        ),
      )
      .where(
        and(
          eq(userAgents.id, input.userAgentId),
          eq(userAgents.userId, identity.userId),
          eq(actors.organizationId, identity.organizationId),
          eq(userAgents.enabled, true),
          isNull(userAgents.deletedAt),
          harnessAgent,
        ),
      ),
  );
  if (!agent) return yield* failWork(new AccessDeniedError());
  // Only the home store knows when enough space has opened. Resume the exact
  // blocked attempt, never a newer failure or an unrelated owner decision.
  const restored = input.capacityRestored;
  if (restored) {
    if ((yield* step(() => homeDeviceOf(db, agent.userAgentId))) !== identity.deviceId)
      return { created: false };
    const [blocked] = yield* step(() =>
      db
        .select({ turn: agentTurns })
        .from(agentTurns)
        .innerJoin(agentSessions, eq(agentSessions.id, agentTurns.sessionId))
        .where(
          and(
            eq(agentTurns.id, restored.turnId),
            eq(agentTurns.attempt, restored.attempt),
            eq(agentTurns.organizationId, identity.organizationId),
            eq(agentTurns.userAgentId, agent.userAgentId),
            eq(agentTurns.ownerUserId, identity.userId),
            eq(agentSessions.kind, "memory"),
            eq(agentTurns.status, "needs_attention"),
            eq(agentTurns.attentionReason, "memory_capacity"),
          ),
        ),
    );
    if (!blocked) return { created: false };
    const created = yield* rerun(db, blocked.turn, now, { automatic: true });
    if (created)
      effectsFor(db).hint({
        audience: realtimeKeys.user(identity.userId),
        domain: "agent-work",
        workOrganizationId: identity.organizationId,
      });
    return { created };
  }
  const { items, hints } = yield* admitEffect(
    db,
    [
      {
        type: "reflect",
        agent,
        deviceId: identity.deviceId,
        through: input.through,
      },
    ],
    now,
  );
  for (const hint of hints) effectsFor(db).hint(hint);
  return { created: items.length > 0 };
});

export function submitReflect(...args: Parameters<typeof submitReflectEffect>) {
  return runWorkflow(submitReflectEffect(...args));
}

const submitEpochEffect = Effect.fn("AgentWork.submitEpoch")(function* (
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  input: { sessionId: string; fromEpoch: number; body: string },
  at?: Date,
) {
  const now = at ?? DateTime.toDateUtc(yield* DateTime.now);
  const [session] = yield* step(() =>
    db
      .select()
      .from(agentSessions)
      .where(
        and(
          eq(agentSessions.id, input.sessionId),
          eq(agentSessions.organizationId, identity.organizationId),
          eq(agentSessions.ownerUserId, identity.userId),
        ),
      ),
  );
  if (!session) return yield* failWork(new AccessDeniedError());
  const { items, hints } = yield* admitEffect(
    db,
    [
      {
        type: "host",
        source: "epoch",
        deviceId: identity.deviceId,
        session,
        fromEpoch: input.fromEpoch,
        body: input.body,
      },
    ],
    now,
  );
  for (const hint of hints) effectsFor(db).hint(hint);
  return { created: items.length > 0 };
});

export function submitEpoch(...args: Parameters<typeof submitEpochEffect>) {
  return runWorkflow(submitEpochEffect(...args));
}
