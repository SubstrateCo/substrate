import type { AgentTurnRunView } from "@substrate/contracts/agent-work/desktop";

import type { RunTransaction } from "../../database.ts";
import { turnRuns } from "../../schema/index.ts";
import { and, asc, desc, eq } from "drizzle-orm";

type TurnRunRow = typeof turnRuns.$inferSelect;

export type NewTurnRun = Pick<
  TurnRunRow,
  "turnId" | "attempt" | "sessionId" | "userAgentId" | "epoch" | "envelope" | "prefixHash"
> & { memoryCursor?: number | null };

export function turnRunView(row: TurnRunRow): AgentTurnRunView {
  return {
    turnId: row.turnId,
    attempt: row.attempt,
    sessionId: row.sessionId,
    userAgentId: row.userAgentId,
    epoch: row.epoch,
    eventCount: row.eventCount,
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

export function turnRunRepository(
  run: RunTransaction,
  invalidateUsage: (organizationId: string) => void,
) {
  return {
    forAgent: (organizationId: string, userAgentId: string) =>
      run((tx) =>
        tx
          .select()
          .from(turnRuns)
          .where(
            and(eq(turnRuns.organizationId, organizationId), eq(turnRuns.userAgentId, userAgentId)),
          )
          .orderBy(asc(turnRuns.createdAt), asc(turnRuns.turnId), asc(turnRuns.attempt))
          .all(),
      ),
    /** Records an attempt before it runs. A retried start of the same attempt replaces its input. */
    begin: (organizationId: string, input: NewTurnRun, now: number) =>
      run(async (tx) => {
        const rows = await tx
          .insert(turnRuns)
          .values({ organizationId, ...input, createdAt: now })
          .onConflictDoUpdate({
            target: [turnRuns.organizationId, turnRuns.turnId, turnRuns.attempt],
            set: {
              envelope: input.envelope,
              prefixHash: input.prefixHash,
              epoch: input.epoch,
              memoryCursor: input.memoryCursor ?? null,
            },
          })
          .returning({ eventCount: turnRuns.eventCount })
          .all();
        if (rows.some((row) => row.eventCount > 0)) invalidateUsage(organizationId);
      }),
    /** Whether an attempt of the turn ran here, without reading its input. */
    ranHere: (organizationId: string, turnId: string) =>
      run(async (tx) =>
        Boolean(
          await tx
            .select({ attempt: turnRuns.attempt })
            .from(turnRuns)
            .where(and(eq(turnRuns.organizationId, organizationId), eq(turnRuns.turnId, turnId)))
            .limit(1)
            .get(),
        ),
      ),
    /**
     * The memory cursor the turn's first attempt here recorded, or undefined before any attempt.
     * A retry rebuilds its memory block from it, without reading the attempts' input.
     */
    firstMemoryCursor: (organizationId: string, turnId: string) =>
      run(async (tx) =>
        (
          await tx
            .select({ memoryCursor: turnRuns.memoryCursor })
            .from(turnRuns)
            .where(and(eq(turnRuns.organizationId, organizationId), eq(turnRuns.turnId, turnId)))
            .orderBy(asc(turnRuns.attempt))
            .limit(1)
            .all()
        ).at(0),
      ),
    /** Every attempt of the turn that ran here, oldest first. */
    forTurn: (organizationId: string, turnId: string) =>
      run((tx) =>
        tx
          .select()
          .from(turnRuns)
          .where(and(eq(turnRuns.organizationId, organizationId), eq(turnRuns.turnId, turnId)))
          .orderBy(asc(turnRuns.attempt))
          .all(),
      ),
    latestInSession: (organizationId: string, sessionId: string) =>
      run((tx) =>
        tx
          .select()
          .from(turnRuns)
          .where(
            and(eq(turnRuns.organizationId, organizationId), eq(turnRuns.sessionId, sessionId)),
          )
          .orderBy(desc(turnRuns.createdAt), desc(turnRuns.attempt))
          .limit(1)
          .get(),
      ),
  };
}
