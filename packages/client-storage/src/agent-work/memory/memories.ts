import {
  memoryLimits,
  memoryOperationSchema,
  memoryScopeKey,
  memoryScopeSchema,
  type MemoryEntry,
  type MemoryOperation,
  type MemoryScope,
  type MemorySource,
} from "@substrate/contracts/agent-work";

import type { LocalTransaction, RunTransaction } from "../../database.ts";
import { memories, memoryReflections, turnRuns } from "../../schema/index.ts";
import { and, asc, eq, gt, inArray, isNull, lt, min, or, sql } from "drizzle-orm";
import { createHash } from "node:crypto";

type MemoryRow = typeof memories.$inferSelect;
type ScopedMemoryRef = { userAgentId: string; kind: "routine" | "subscription"; id: string };
export interface MemoryOrigin {
  turnId: string | null;
  conversationId: string | null;
  threadId: string | null;
  private?: boolean;
}
export type MemoryWriteOperation = (
  | Exclude<MemoryOperation, { op: "add" }>
  | (Extract<MemoryOperation, { op: "add" }> & { replaces?: string })
) & { provenance?: readonly MemorySource[] };

function mergeSources(...groups: readonly (readonly MemorySource[])[]) {
  const sources = new Map<string, MemorySource>();
  for (const source of groups.flat()) {
    const key = JSON.stringify([
      source.memoryId,
      source.turnId,
      source.conversationId,
      source.threadId,
      source.inputId,
    ]);
    const previous = sources.get(key);
    sources.set(key, { ...source, private: source.private || previous?.private === true });
  }
  return [...sources.values()];
}

const ofAgent = (organizationId: string, userAgentId: string) =>
  and(eq(memories.organizationId, organizationId), eq(memories.userAgentId, userAgentId));
const live = (row: MemoryRow, now: number) =>
  row.removedAt === null && (row.expiresAt === null || row.expiresAt > now);
const liveAt = (now: number) =>
  and(isNull(memories.removedAt), or(isNull(memories.expiresAt), gt(memories.expiresAt, now)));

function view(row: MemoryRow): MemoryEntry {
  const scope = memoryScopeSchema.parse(
    row.scopeId === null ? { kind: row.scopeKind } : { kind: row.scopeKind, id: row.scopeId },
  );
  return {
    id: row.id,
    scope,
    text: row.text,
    expiresAt: row.expiresAt === null ? null : new Date(row.expiresAt).toISOString(),
    originTurnId: row.originTurnId,
    originConversationId: row.originConversationId,
    originThreadId: row.originThreadId,
    originPrivate: row.originPrivate,
    sources: row.sources,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function validateText(scope: MemoryScope, text: string) {
  const cap =
    scope.kind === "profile" || scope.kind === "notes"
      ? memoryLimits.shortEntryChars
      : memoryLimits.scopedEntryChars;
  if (text.length > cap)
    throw new Error(`Memory entry exceeds ${cap} characters; merge or replace entries first.`);
}

function expiry(scope: MemoryScope, expiresAt: string | undefined, now: number) {
  if (!expiresAt) return scope.kind === "notes" ? now + memoryLimits.notesDefaultExpiryMs : null;
  const value = Date.parse(expiresAt);
  if (!Number.isFinite(value) || value <= now)
    throw new Error("Memory expiry must be in the future.");
  if (scope.kind === "notes" && value > now + memoryLimits.notesMaxExpiryMs)
    throw new Error("Notes must expire within 90 days.");
  return value;
}

async function remove(tx: LocalTransaction, row: MemoryRow, now: number) {
  await tx
    .update(memories)
    .set({ text: "", removedAt: now, updatedAt: now })
    .where(and(ofAgent(row.organizationId, row.userAgentId), eq(memories.id, row.id)));
}

export function memoryRepository(
  run: RunTransaction,
  reflectionChanged: (organizationId: string, userAgentId: string) => void = () => {},
) {
  /** Next expiry or tombstone-retention deadline; undefined means not yet known. */
  let purgeDue: number | undefined;
  let applies = 0;
  let scopeCache: { key: string; version: number; refs: ScopedMemoryRef[] } | undefined;
  return {
    reviewCommit: (organizationId: string, userAgentId: string, turnId: string) =>
      run(
        async (tx) =>
          (
            await tx
              .select({ receipt: turnRuns.memoryReview })
              .from(turnRuns)
              .where(
                and(
                  eq(turnRuns.organizationId, organizationId),
                  eq(turnRuns.userAgentId, userAgentId),
                  eq(turnRuns.turnId, turnId),
                  sql`${turnRuns.memoryReview} IS NOT NULL`,
                ),
              )
              .limit(1)
              .get()
          )?.receipt ?? undefined,
      ),
    scopedRefs: (organizationId: string, userAgentIds: readonly string[], now: number) => {
      if (!userAgentIds.length) return Promise.resolve([]);
      const key = JSON.stringify([organizationId, ...userAgentIds.toSorted()]);
      if (scopeCache?.key === key && scopeCache.version === applies)
        return Promise.resolve(scopeCache.refs);
      return run(async (tx) => {
        const rows = await tx
          .selectDistinct({
            userAgentId: memories.userAgentId,
            kind: memories.scopeKind,
            id: memories.scopeId,
          })
          .from(memories)
          .where(
            and(
              eq(memories.organizationId, organizationId),
              inArray(memories.userAgentId, [...userAgentIds]),
              inArray(memories.scopeKind, ["routine", "subscription"]),
              liveAt(now),
            ),
          )
          .all();
        const refs = rows.flatMap<ScopedMemoryRef>((row) =>
          (row.kind === "routine" || row.kind === "subscription") && row.id
            ? [{ userAgentId: row.userAgentId, kind: row.kind, id: row.id }]
            : [],
        );
        scopeCache = { key, version: applies, refs };
        return refs;
      });
    },
    /** Omit scopes to read every scope, as the keeper and owner do. */
    list: (
      organizationId: string,
      userAgentId: string,
      scopes?: readonly MemoryScope[],
      now = Date.now(),
    ) =>
      run(async (tx) => {
        if (scopes?.length === 0) return [];
        const rows = await tx
          .select()
          .from(memories)
          .where(
            and(
              ofAgent(organizationId, userAgentId),
              liveAt(now),
              scopes && inArray(memories.scopeKey, scopes.map(memoryScopeKey)),
            ),
          )
          .orderBy(asc(memories.createdAt), asc(memories.id))
          .all();
        return rows.map(view);
      }),
    changedSince: (
      organizationId: string,
      userAgentId: string,
      scopeKeys: readonly string[],
      since: number,
      now = Date.now(),
    ) =>
      run(async (tx) => {
        if (!scopeKeys.length) return { entries: [], removedIds: [] };
        // Expiry can remove an entry without a write advancing updatedAt.
        const removed = sql`coalesce(${memories.removedAt}, ${memories.expiresAt})`;
        const rows = await tx
          .select()
          .from(memories)
          .where(
            and(
              ofAgent(organizationId, userAgentId),
              inArray(memories.scopeKey, [...scopeKeys]),
              or(
                and(liveAt(now), gt(memories.updatedAt, since)),
                sql`${removed} > ${since} AND ${removed} <= ${now}`,
              ),
            ),
          )
          .orderBy(asc(memories.updatedAt), asc(memories.id))
          .all();
        const entries: MemoryEntry[] = [];
        const removedIds: string[] = [];
        for (const row of rows) {
          if (live(row, now)) entries.push(view(row));
          else removedIds.push(row.id);
        }
        return { entries, removedIds };
      }),
    apply: (
      organizationId: string,
      userAgentId: string,
      operations: readonly MemoryWriteOperation[],
      origin: MemoryOrigin,
      now: number,
      expectedEntries?: readonly MemoryEntry[],
      review?: { turnId: string; attempt: number; through: string },
    ) =>
      run(async (tx) => {
        const fingerprint = review
          ? createHash("sha256").update(JSON.stringify(operations)).digest("hex")
          : "";
        if (review) {
          const previous = await tx
            .select({ receipt: turnRuns.memoryReview })
            .from(turnRuns)
            .where(
              and(
                eq(turnRuns.organizationId, organizationId),
                eq(turnRuns.userAgentId, userAgentId),
                eq(turnRuns.turnId, review.turnId),
                sql`${turnRuns.memoryReview} IS NOT NULL`,
              ),
            )
            .limit(1)
            .get();
          if (previous?.receipt) {
            if (previous.receipt.fingerprint !== fingerprint)
              throw new Error("This review already committed. Finish without further writes.");
            return { applied: previous.receipt.applied, createdIds: previous.receipt.createdIds };
          }
        }
        if (expectedEntries) {
          const rows = await tx
            .select()
            .from(memories)
            .where(and(ofAgent(organizationId, userAgentId), liveAt(now)))
            .orderBy(asc(memories.createdAt), asc(memories.id))
            .all();
          if (JSON.stringify(rows.map(view)) !== JSON.stringify(expectedEntries))
            throw new Error(
              "Memory changed since this review began. End this review without further writes; a fresh review is needed.",
            );
        }
        applies++;
        purgeDue = undefined;
        const createdIds: string[] = [];
        for (const { provenance, ...input } of operations) {
          const operation = memoryOperationSchema.parse(
            input.op === "add"
              ? {
                  op: input.op,
                  scope: input.scope,
                  text: input.text,
                  expiresAt: input.expiresAt,
                  private: input.private,
                  sources: input.sources,
                }
              : input,
          );
          if (operation.op === "consolidate") {
            if (!expectedEntries)
              throw new Error("Only a snapshot-checked review can consolidate profile rules.");
            const rows = await tx
              .select()
              .from(memories)
              .where(and(ofAgent(organizationId, userAgentId), inArray(memories.id, operation.ids)))
              .all();
            if (
              rows.length !== operation.ids.length ||
              rows.some((row) => row.scopeKind !== "profile" || !live(row, now))
            )
              throw new Error("Consolidation needs live profile entries from this review.");
            if (rows.some((row) => row.expiresAt !== rows[0]!.expiresAt))
              throw new Error("Rules with different expiries must stay separate.");
            if (!rows.some((row) => row.text === operation.text))
              throw new Error(
                "Copy one existing rule verbatim. New wording requires an owner input.",
              );
            validateText({ kind: "profile" }, operation.text);
            const ordered = operation.ids.map((id) => rows.find((row) => row.id === id)!);
            const sources = mergeSources(
              ...ordered.map((row) => [
                ...row.sources,
                {
                  memoryId: row.id,
                  turnId: row.originTurnId,
                  conversationId: row.originConversationId,
                  threadId: row.originThreadId,
                  private: row.originPrivate,
                },
              ]),
            );
            const retained = ordered[0]!;
            await tx
              .update(memories)
              .set({
                text: operation.text,
                sources,
                originPrivate:
                  origin.private === true ||
                  ordered.some((row) => row.originPrivate) ||
                  sources.some((source) => source.private),
                // Consolidation must not extend a rule's lifetime.
                expiresAt: retained.expiresAt,
                updatedAt: now,
              })
              .where(and(ofAgent(organizationId, userAgentId), eq(memories.id, retained.id)));
            for (const row of ordered.slice(1)) await remove(tx, row, now);
            continue;
          }
          if (operation.op !== "remove" && operation.sources && provenance === undefined)
            throw new Error("Memory sources must be resolved by the host before saving.");
          const source =
            provenance ??
            (origin.turnId || origin.conversationId
              ? [{ memoryId: null, ...origin, private: origin.private === true }]
              : []);
          if (operation.op === "add") {
            validateText(operation.scope, operation.text);
            const replaces = input.op === "add" ? input.replaces : undefined;
            let originPrivate = origin.private === true || operation.private === true;
            let sources = mergeSources(source);
            if (replaces) {
              const previous = await tx
                .select()
                .from(memories)
                .where(and(ofAgent(organizationId, userAgentId), eq(memories.id, replaces)))
                .get();
              if (
                !previous ||
                !live(previous, now) ||
                previous.scopeKey !== memoryScopeKey(operation.scope)
              )
                throw new Error("Memory entry not found in this scope.");
              await remove(tx, previous, now);
              originPrivate ||= previous.originPrivate;
              sources = mergeSources(previous.sources, sources);
            }
            const id = crypto.randomUUID();
            await tx.insert(memories).values({
              organizationId,
              userAgentId,
              id,
              scopeKey: memoryScopeKey(operation.scope),
              scopeKind: operation.scope.kind,
              scopeId: "id" in operation.scope ? operation.scope.id : null,
              text: operation.text,
              expiresAt: expiry(operation.scope, operation.expiresAt, now),
              originTurnId: origin.turnId,
              originConversationId: origin.conversationId,
              originThreadId: origin.threadId,
              originPrivate: originPrivate || sources.some((entry) => entry.private),
              sources,
              createdAt: now,
              updatedAt: now,
            });
            createdIds.push(id);
          } else {
            const row = await tx
              .select()
              .from(memories)
              .where(and(ofAgent(organizationId, userAgentId), eq(memories.id, operation.id)))
              .get();
            if (operation.op === "remove") {
              if (row && row.removedAt === null) await remove(tx, row, now);
              continue;
            }
            if (!row || !live(row, now)) throw new Error("Memory entry not found.");
            validateText(view(row).scope, operation.text);
            const sources = mergeSources(row.sources, source);
            await tx
              .update(memories)
              .set({
                text: operation.text,
                expiresAt:
                  operation.expiresAt === undefined
                    ? row.expiresAt
                    : expiry(view(row).scope, operation.expiresAt, now),
                originTurnId: origin.turnId,
                originConversationId: origin.conversationId,
                originThreadId: origin.threadId,
                originPrivate:
                  row.originPrivate ||
                  origin.private === true ||
                  sources.some((entry) => entry.private),
                sources,
                updatedAt: now,
              })
              .where(and(ofAgent(organizationId, userAgentId), eq(memories.id, row.id)));
          }
        }
        const rows = await tx
          .select({
            scopeKey: memories.scopeKey,
            scopeKind: memories.scopeKind,
            text: memories.text,
          })
          .from(memories)
          .where(and(ofAgent(organizationId, userAgentId), liveAt(now)))
          .all();
        const totals = new Map<
          string,
          { chars: number; entries: number; kind: MemoryScope["kind"] }
        >();
        for (const row of rows) {
          const total = totals.get(row.scopeKey) ?? { chars: 0, entries: 0, kind: row.scopeKind };
          total.chars += row.text.length;
          total.entries++;
          totals.set(row.scopeKey, total);
        }
        for (const total of totals.values()) {
          const over =
            total.kind === "notes"
              ? total.entries > memoryLimits.notesEntries
              : total.chars >
                (total.kind === "profile" ? memoryLimits.profileChars : memoryLimits.scopedChars);
          if (over) throw new Error("Memory is full; merge or replace entries first.");
        }
        if (review) {
          const saved = await tx
            .update(turnRuns)
            .set({
              memoryReview: {
                through: review.through,
                fingerprint,
                applied: operations.length,
                createdIds,
              },
            })
            .where(
              and(
                eq(turnRuns.organizationId, organizationId),
                eq(turnRuns.userAgentId, userAgentId),
                eq(turnRuns.turnId, review.turnId),
                eq(turnRuns.attempt, review.attempt),
              ),
            )
            .returning({ turnId: turnRuns.turnId })
            .all();
          if (!saved.length) throw new Error("Memory review attempt not found.");
          await tx
            .insert(memoryReflections)
            .values({
              organizationId,
              userAgentId,
              through: review.through,
              reflectedAt: now,
            })
            .onConflictDoUpdate({
              target: [memoryReflections.organizationId, memoryReflections.userAgentId],
              set: { through: review.through, reflectedAt: now },
              setWhere: sql`cast(${memoryReflections.through} as integer) < cast(${review.through} as integer)`,
            });
        }
        return { applied: operations.length, createdIds };
      }).then((result) => {
        if (review) reflectionChanged(organizationId, userAgentId);
        return result;
      }),
    /** Erases expired entries and deletes old tombstones. Runs no statement before it is due. */
    purgeExpired: async (now: number) => {
      if (purgeDue !== undefined && now < purgeDue) return;
      const seen = applies;
      const due = await run(async (tx) => {
        await tx
          .update(memories)
          .set({ text: "", removedAt: memories.expiresAt, updatedAt: memories.expiresAt })
          .where(and(isNull(memories.removedAt), lt(memories.expiresAt, now + 1)));
        await tx
          .delete(memories)
          .where(lt(memories.removedAt, now - memoryLimits.tombstoneRetentionMs));
        const next = await tx
          .select({
            expiry: sql<
              number | null
            >`min(CASE WHEN ${memories.removedAt} IS NULL THEN ${memories.expiresAt} END)`,
            tombstone: min(memories.removedAt),
          })
          .from(memories)
          .get();
        return Math.min(
          Number(next?.expiry ?? Infinity),
          Number(next?.tombstone ?? Infinity) + memoryLimits.tombstoneRetentionMs + 1,
        );
      });
      if (applies === seen) purgeDue = due;
    },
  };
}
