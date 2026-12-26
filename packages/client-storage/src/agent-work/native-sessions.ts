import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import type { LocalTransaction, RunTransaction } from "../database.ts";
import { nativeSessions, type EpochRotationReason } from "../schema/index.ts";
import { advanceThreadHistory } from "./thread-cursor.ts";
import { and, eq, isNotNull, isNull, lt, or, sql } from "drizzle-orm";

export type NativeSessionRow = typeof nativeSessions.$inferSelect;

const scoped = (organizationId: string, sessionId: string) =>
  and(eq(nativeSessions.organizationId, organizationId), eq(nativeSessions.sessionId, sessionId));

const missing = () => new Error("Session not found.");

function sessionOf(tx: LocalTransaction, organizationId: string, sessionId: string) {
  return tx.select().from(nativeSessions).where(scoped(organizationId, sessionId)).get();
}

async function requireSession(tx: LocalTransaction, organizationId: string, sessionId: string) {
  const row = await sessionOf(tx, organizationId, sessionId);
  if (!row) throw missing();
  return row;
}

async function rotate(
  tx: LocalTransaction,
  row: NativeSessionRow,
  now: number,
  resetGeneration = row.resetGeneration,
) {
  await tx
    .update(nativeSessions)
    .set({
      epoch: row.epoch + 1,
      epochTurns: 0,
      nativeSessionId: null,
      prefix: null,
      policyVersion: null,
      workspace: null,
      rotation: null,
      threadCursor: null,
      memoryCursor: null,
      resetGeneration,
      updatedAt: now,
    })
    .where(scoped(row.organizationId, row.sessionId));
  return row.epoch + 1;
}

export function nativeSessionRepository(
  run: RunTransaction,
  invalidateUsage: (organizationId: string, changedAt?: number) => void,
) {
  const rotateSession: typeof rotate = (tx, row, now, resetGeneration) => {
    invalidateUsage(row.organizationId);
    return rotate(tx, row, now, resetGeneration);
  };
  return {
    get: (organizationId: string, sessionId: string) =>
      run((tx) => sessionOf(tx, organizationId, sessionId)),
    ensure: (
      organizationId: string,
      input: { sessionId: string; userAgentId: string; harness: HarnessKind },
      now: number,
    ) =>
      run(async (tx) => {
        const inserted = await tx
          .insert(nativeSessions)
          .values({ organizationId, ...input, createdAt: now, updatedAt: now })
          .onConflictDoNothing()
          .returning({ sessionId: nativeSessions.sessionId })
          .all();
        if (inserted.length) invalidateUsage(organizationId, now);
        const row = await requireSession(tx, organizationId, input.sessionId);
        if (row.harness === input.harness) return row;
        await rotateSession(tx, row, now);
        await tx
          .update(nativeSessions)
          .set({ harness: input.harness })
          .where(scoped(organizationId, input.sessionId));
        return requireSession(tx, organizationId, input.sessionId);
      }),
    /**
     * Check the start of a line in SQLite without reading out each session's prefix.
     */
    openForAgent: (organizationId: string, userAgentId: string, lineStart: string | null) =>
      run((tx) =>
        tx
          .select({
            sessionId: nativeSessions.sessionId,
            workspace: nativeSessions.workspace,
            rotation: nativeSessions.rotation,
            updatedAt: nativeSessions.updatedAt,
            hasLineStart:
              lineStart === null
                ? sql<boolean>`1`.mapWith(Boolean)
                : sql<boolean>`instr(char(10) || ${nativeSessions.prefix}, char(10) || ${lineStart}) > 0`.mapWith(
                    Boolean,
                  ),
          })
          .from(nativeSessions)
          .where(
            and(
              eq(nativeSessions.organizationId, organizationId),
              eq(nativeSessions.userAgentId, userAgentId),
              isNotNull(nativeSessions.prefix),
              or(isNull(nativeSessions.rotation), eq(nativeSessions.rotation, "retry")),
            ),
          )
          .all(),
      ),
    /**
     * Records the native session the epoch opened. The host stored the epoch's prefix with
     * setPrefix before the open, so it passes only the ID; a prefix is for callers without one.
     */
    opened: (
      organizationId: string,
      sessionId: string,
      input: { nativeSessionId: string; prefix?: string; policyVersion?: number },
      now: number,
    ) =>
      run((tx) =>
        tx
          .update(nativeSessions)
          .set({ ...input, updatedAt: now })
          .where(scoped(organizationId, sessionId)),
      ),
    /**
     * Records the epoch's prefix. The first one also fixes the epoch's working folder; a later
     * one, such as after a policy change, keeps it.
     */
    setPrefix: (
      organizationId: string,
      sessionId: string,
      input: { prefix: string; policyVersion: number; workspace: string | null },
      now: number,
    ) =>
      run(async (tx) => {
        const row = await tx
          .select({ first: isNull(nativeSessions.prefix).mapWith(Boolean) })
          .from(nativeSessions)
          .where(scoped(organizationId, sessionId))
          .get();
        if (!row) throw missing();
        const values: Partial<NativeSessionRow> = {
          prefix: input.prefix,
          policyVersion: input.policyVersion,
          updatedAt: now,
        };
        if (row.first) values.workspace = input.workspace;
        await tx.update(nativeSessions).set(values).where(scoped(organizationId, sessionId));
      }),
    /** Counts a finished turn of the epoch. Returns what decides the epoch's next step. */
    countTurn: (organizationId: string, sessionId: string, now: number) =>
      run(async (tx) => {
        const row = (
          await tx
            .update(nativeSessions)
            .set({ epochTurns: sql`${nativeSessions.epochTurns} + 1`, updatedAt: now })
            .where(scoped(organizationId, sessionId))
            .returning({ epochTurns: nativeSessions.epochTurns, rotation: nativeSessions.rotation })
            .all()
        ).at(0);
        if (!row) throw missing();
        return row;
      }),
    /** Moves the epoch's memory cursor forward, in milliseconds. Never back. */
    advanceMemoryCursor: (organizationId: string, sessionId: string, cursor: number, now: number) =>
      run(async (tx) => {
        const moved = await tx
          .update(nativeSessions)
          .set({ memoryCursor: cursor, updatedAt: now })
          .where(
            and(
              scoped(organizationId, sessionId),
              or(isNull(nativeSessions.memoryCursor), lt(nativeSessions.memoryCursor, cursor)),
            ),
          )
          .returning({ sessionId: nativeSessions.sessionId })
          .all();
        if (moved.length) return;
        const row = await tx
          .select({ sessionId: nativeSessions.sessionId })
          .from(nativeSessions)
          .where(scoped(organizationId, sessionId))
          .get();
        if (!row) throw missing();
      }),
    /** Merge deliveries in the transaction so overlapping steering cannot erase them. */
    advanceThreadCursor: (
      organizationId: string,
      sessionId: string,
      delivered: string[] | string,
      now: number,
      epoch?: number,
    ) =>
      run(async (tx) => {
        const row = await tx
          .select({ threadCursor: nativeSessions.threadCursor, epoch: nativeSessions.epoch })
          .from(nativeSessions)
          .where(scoped(organizationId, sessionId))
          .get();
        if (!row) throw missing();
        if (epoch !== undefined && row.epoch !== epoch) return;
        const threadCursor = advanceThreadHistory(row.threadCursor, delivered);
        if (threadCursor === row.threadCursor) return;
        await tx
          .update(nativeSessions)
          .set({ threadCursor, updatedAt: now })
          .where(scoped(organizationId, sessionId));
      }),
    /**
     * Requests rotation. A `submit` result requires a server handoff; keep the rotation pending
     * until that handoff turn ends.
     */
    requestRotation: (
      organizationId: string,
      sessionId: string,
      reason: EpochRotationReason,
      now: number,
    ) =>
      run(async (tx) => {
        const row = await requireSession(tx, organizationId, sessionId);
        if (row.rotation && row.rotation !== "retry") return { action: "pending" as const };
        if (!row.nativeSessionId) {
          await rotateSession(tx, row, now);
          return { action: "rotated" as const };
        }
        await tx
          .update(nativeSessions)
          .set({ rotation: reason, updatedAt: now })
          .where(scoped(organizationId, sessionId));
        return { action: "submit" as const, fromEpoch: row.epoch };
      }),
    retryRotation: (organizationId: string, sessionId: string, epoch: number, now: number) =>
      run((tx) =>
        tx
          .update(nativeSessions)
          .set({ rotation: "retry", updatedAt: now })
          .where(and(scoped(organizationId, sessionId), eq(nativeSessions.epoch, epoch))),
      ),
    rotate: (organizationId: string, sessionId: string, now: number) =>
      run(async (tx) =>
        rotateSession(tx, await requireSession(tx, organizationId, sessionId), now),
      ),
    /**
     * Applies the server session's reset generation. A higher generation than the current
     * epoch started after begins a new epoch. Returns whether it did.
     */
    applyReset: (organizationId: string, sessionId: string, resetGeneration: number, now: number) =>
      run(async (tx) => {
        const row = await requireSession(tx, organizationId, sessionId);
        if (resetGeneration <= row.resetGeneration) return false;
        await rotateSession(tx, row, now, resetGeneration);
        return true;
      }),
    /** Open sessions whose policy is older than `below`, and that do not rotate yet. */
    outdatedPolicy: (organizationId: string, below: number) =>
      run((tx) =>
        tx
          .select({
            sessionId: nativeSessions.sessionId,
            userAgentId: nativeSessions.userAgentId,
            updatedAt: nativeSessions.updatedAt,
          })
          .from(nativeSessions)
          .where(
            and(
              eq(nativeSessions.organizationId, organizationId),
              isNotNull(nativeSessions.policyVersion),
              lt(nativeSessions.policyVersion, below),
              isNull(nativeSessions.rotation),
            ),
          )
          .all(),
      ),
    /** Acknowledges only newer rule versions without changing the epoch's prefix. */
    readPolicyChanges: (
      organizationId: string,
      sessionId: string,
      policyVersion: number,
      now: number,
    ) =>
      run((tx) =>
        tx
          .update(nativeSessions)
          .set({ policyVersion, updatedAt: now })
          .where(
            and(
              scoped(organizationId, sessionId),
              isNotNull(nativeSessions.policyVersion),
              lt(nativeSessions.policyVersion, policyVersion),
            ),
          ),
      ),
  };
}
