import type { TurnContext, TurnPlace } from "@substrate/contracts/agent-tools";
import { parseSessionKey, sessionKeys } from "@substrate/contracts/agent-work";
import { turnMachine } from "@substrate/contracts/agent-work";
import type { TurnKind } from "@substrate/contracts/harness-runtime";

import type { DatabaseExecutor } from "../../core/executor";
import {
  availableAgentSlots,
  availableDeviceSlots,
} from "../../features/agent-work/host/claims/execution-slots";
import { leaseUntil } from "../../features/agent-work/host/leases/lease-time";
import { ensureSession } from "../../features/agent-work/queue/sessions";
import { agentTurns, agentRoutines, agentSessions, agentSubscriptions } from "../../schema";
import { and, eq, inArray } from "drizzle-orm";

export interface TurnSpec {
  key: string;
  kind: TurnKind;
  origin: TurnPlace | null;
  destination?: TurnPlace | null;
  handoff?: boolean;
  installationId?: string;
  leaseDeviceId?: string;
  approvedReport?: boolean;
}

export const dmTurn = (conversationId: string, kind: TurnKind = "interactive"): TurnSpec => ({
  key: sessionKeys.dm(conversationId),
  kind,
  origin: { conversationId, threadId: null },
});

export const threadTurn = (conversationId: string, rootId: string): TurnSpec => ({
  key: sessionKeys.thread(rootId),
  kind: "interactive",
  origin: { conversationId, threadId: rootId },
});

export const routineTurn = (destination: TurnPlace | null): TurnSpec => ({
  key: sessionKeys.routine(crypto.randomUUID()),
  kind: "unattended",
  origin: null,
  destination,
});

type Agent = {
  agentId: string;
  actorId: string;
  device: { id: string };
  identity: { userId: string; organizationId: string };
};

export async function insertTurn(db: DatabaseExecutor, agent: Agent, spec: TurnSpec) {
  const now = new Date();
  const kind = parseSessionKey(spec.key)?.kind;
  if (!kind) throw new Error("The test turn has an invalid session key.");
  const ref = {
    organizationId: agent.identity.organizationId,
    userAgentId: agent.agentId,
    agentActorEntityId: agent.actorId,
    ownerUserId: agent.identity.userId,
  };
  const session = await ensureSession(
    db,
    ref,
    { key: spec.key, kind, origin: spec.origin, destination: spec.destination ?? null },
    now,
  );
  if (kind === "subscription") {
    const [source] = await db
      .select()
      .from(agentSubscriptions)
      .where(
        and(
          eq(agentSubscriptions.id, parseSessionKey(spec.key)!.id),
          eq(agentSubscriptions.userAgentId, agent.agentId),
        ),
      );
    if (source)
      await db
        .update(agentSessions)
        .set({ sourceRevision: source.revision })
        .where(eq(agentSessions.id, session.id));
  }
  if (spec.approvedReport && spec.destination) {
    await db
      .insert(agentRoutines)
      .values({
        ...ref,
        id: parseSessionKey(spec.key)!.id,
        name: "Scheduled report",
        prompt: "Post one report.",
        cron: "0 9 * * *",
        timezone: "UTC",
        approvedRevision: 1,
        allowReport: true,
        destinationConversationId: spec.destination.conversationId,
        destinationThreadId: spec.destination.threadId,
      })
      .onConflictDoNothing();
    await db
      .update(agentSessions)
      .set({ sourceRevision: 1 })
      .where(eq(agentSessions.id, session.id));
  }
  // Each fixture call represents the next turn in this conversation.
  await db
    .update(agentTurns)
    .set({ status: turnMachine.events.complete.to, finishedAt: now })
    .where(
      and(
        eq(agentTurns.sessionId, session.id),
        inArray(agentTurns.status, turnMachine.from("complete")),
      ),
    );
  const [turn] = await db
    .insert(agentTurns)
    .values({
      ...ref,
      sessionId: session.id,
      reportSent: spec.approvedReport || kind === "subscription" ? false : null,
      executionSlot: (await availableAgentSlots(db, agent.agentId))[0] ?? 0,
      deviceSlot: (await availableDeviceSlots(db, spec.leaseDeviceId ?? agent.device.id))[0] ?? 0,
      folderKey: `test:${crypto.randomUUID()}`,
      kind: spec.kind,
      status: "running",
      handoff: spec.handoff ?? false,
      leaseDeviceId: spec.leaseDeviceId ?? agent.device.id,
      leaseExpiresAt: leaseUntil(now),
      startedAt: now,
    })
    .returning();
  return turn!;
}

export function turnContexts(db: DatabaseExecutor, agent: Agent) {
  const turns = new WeakMap<TurnSpec, Promise<TurnContext>>();
  return (spec: TurnSpec) => {
    let turn = turns.get(spec);
    if (!turn) {
      turn = insertTurn(db, agent, spec).then((row) => ({ turnId: row.id, attempt: row.attempt }));
      turns.set(spec, turn);
    }
    return turn;
  };
}

export const callerOf = (spec: TurnSpec, home: string) =>
  "installationId" in spec ? spec.installationId : home;
