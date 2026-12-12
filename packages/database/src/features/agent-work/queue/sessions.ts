import type { TurnPlace } from "@substrate/contracts/agent-tools";
import { folderKeys, sessionMachine, type AgentSessionKind } from "@substrate/contracts/agent-work";

import type { DatabaseExecutor } from "../../../core/executor";
import type { usageCharge } from "../admission/goal-budget";
import { inStates } from "../machine-sql";
import { agentSessions } from "./sessions.schema";
import { and, eq } from "drizzle-orm";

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
export async function ensureSession(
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
  const [existing] = await read();
  if (existing) return existing;
  const [inserted] = await db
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
    .returning();
  if (inserted) return inserted;
  const [row] = await read();
  if (!row) throw new Error("The session was not saved.");
  return row;
}

export async function setSessionStatus(
  db: DatabaseExecutor,
  id: string,
  event: keyof typeof sessionMachine.events,
  now: Date,
  charge?: ReturnType<typeof usageCharge>,
) {
  await db
    .update(agentSessions)
    .set({ status: sessionMachine.events[event].to, updatedAt: now, ...charge })
    .where(
      and(eq(agentSessions.id, id), inStates(agentSessions.status, sessionMachine.from(event))),
    );
}
