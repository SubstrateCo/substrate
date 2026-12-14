import type { TurnPlace } from "@substrate/contracts/agent-tools";
import { folderKeys, sessionMachine, type AgentSessionKind } from "@substrate/contracts/agent-work";

import type { DatabaseExecutor } from "../../../core/executor";
import { inStates } from "../machine-sql";
import { failWork, runWorkflow, step } from "../workflow";
import { agentSessions } from "./sessions.schema";
import { and, eq } from "drizzle-orm";
import { Effect } from "effect";

export type SessionRow = typeof agentSessions.$inferSelect;

export interface AgentRef {
  organizationId: string;
  userAgentId: string;
  agentActorEntityId: string;
  ownerUserId: string;
}
export type AgentOwner = Pick<AgentRef, "organizationId" | "ownerUserId">;

export interface EnsureSessionInput {
  key: string;
  kind: AgentSessionKind;
  origin?: TurnPlace | null;
  destination?: TurnPlace | null;
}

export const agentColumns = (agent: AgentRef): AgentRef => ({
  organizationId: agent.organizationId,
  userAgentId: agent.userAgentId,
  agentActorEntityId: agent.agentActorEntityId,
  ownerUserId: agent.ownerUserId,
});

export function folderKey(session: Pick<SessionRow, "kind" | "key" | "userAgentId">) {
  if (session.kind === "memory") return folderKeys.memory(session.userAgentId);
  return folderKeys.main(session.userAgentId);
}

/** Reads the agent's session for the key, and creates it when missing. The unique key decides races. */
export const ensureSessionEffect = Effect.fn("ensureSessionEffect")(function* (
  db: DatabaseExecutor,
  agent: AgentRef,
  input: EnsureSessionInput,
  now: Date,
) {
  const read = () =>
    db
      .select()
      .from(agentSessions)
      .where(
        and(
          eq(agentSessions.organizationId, agent.organizationId),
          eq(agentSessions.userAgentId, agent.userAgentId),
          eq(agentSessions.key, input.key),
        ),
      );
  const [existing] = yield* step(read);
  if (existing) return existing;
  const [inserted] = yield* step(() =>
    db
      .insert(agentSessions)
      .values({
        ...agentColumns(agent),
        key: input.key,
        kind: input.kind,
        originConversationId: input.origin?.conversationId ?? null,
        originThreadId: input.origin?.threadId ?? null,
        destinationConversationId: input.destination?.conversationId ?? null,
        destinationThreadId: input.destination?.threadId ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing({
        target: [agentSessions.organizationId, agentSessions.userAgentId, agentSessions.key],
      })
      .returning(),
  );
  if (inserted) return inserted;
  const [row] = yield* step(read);
  if (!row) return yield* failWork(new Error("The session was not saved."));
  return row;
});

export function ensureSession(...args: Parameters<typeof ensureSessionEffect>) {
  return runWorkflow(ensureSessionEffect(...args));
}

const setSessionStatusEffect = Effect.fn("setSessionStatusEffect")(function* (
  db: DatabaseExecutor,
  id: string,
  event: keyof typeof sessionMachine.events,
  now: Date,
) {
  yield* step(() =>
    db
      .update(agentSessions)
      .set({ status: sessionMachine.events[event].to, updatedAt: now })
      .where(
        and(eq(agentSessions.id, id), inStates(agentSessions.status, sessionMachine.from(event))),
      ),
  );
});

export function setSessionStatus(...args: Parameters<typeof setSessionStatusEffect>) {
  return runWorkflow(setSessionStatusEffect(...args));
}
