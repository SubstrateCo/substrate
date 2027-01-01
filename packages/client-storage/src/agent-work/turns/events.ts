import type { TurnEventData, TurnEventKind, TurnEventView } from "@substrate/contracts/agent-work";

import type { RunTransaction } from "../../database.ts";
import { nativeSessions, turnEvents, turnRuns } from "../../schema/index.ts";
import { cacheKey } from "../cache-key.ts";
import {
  and,
  asc,
  eq,
  exists,
  gt,
  gte,
  inArray,
  lt,
  lte,
  max,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";

export type NewTurnEvent = {
  [K in TurnEventKind]: { kind: K; data: TurnEventData[K]; itemId?: string | null };
}[TurnEventKind];

type TurnEventRow = typeof turnEvents.$inferSelect;
type UsageRow = {
  createdAt: number;
  userAgentId: string;
  harness: string | null;
  usage?: TurnEventData["turn_finished"]["usage"];
};
/** The local append position, not the sequence within one turn. */
const position = sql<number>`turn_events.rowid`;

function cursorPosition(cursor: string) {
  const value = Number(cursor);
  if (!/^\d+$/.test(cursor) || !Number.isSafeInteger(value))
    throw new Error("Invalid transcript cursor.");
  return value;
}

function eventView(row: TurnEventRow): TurnEventView {
  // SAFETY: rows are written only by append, which pairs each kind with its data shape.
  return {
    turnId: row.turnId,
    seq: row.seq,
    attempt: row.attempt,
    kind: row.kind,
    itemId: row.itemId,
    data: row.data,
    createdAt: new Date(row.createdAt).toISOString(),
  } as TurnEventView;
}

const ofTurn = (organizationId: string, turnId: string) =>
  and(eq(turnEvents.organizationId, organizationId), eq(turnEvents.turnId, turnId));

const eventRun = and(
  eq(turnRuns.organizationId, turnEvents.organizationId),
  eq(turnRuns.turnId, turnEvents.turnId),
  eq(turnRuns.attempt, turnEvents.attempt),
);
const ofAgent = (organizationId: string, userAgentId: string) =>
  and(eq(turnEvents.organizationId, organizationId), eq(turnRuns.userAgentId, userAgentId));

export function eventRepository(run: RunTransaction) {
  /** Cache the latest append position for each agent in each organization. */
  const newest = new Map<string, number>();
  /** Each turn's last event number, once read. Only append numbers events, one at a time. */
  const lastSeq = new Map<string, number>();
  // One report window per store. Callers read these rows immutably.
  let usageWindow:
    | {
        organizationId: string;
        since: number;
        until: number;
        latestRunAt: number;
        rows: UsageRow[];
      }
    | undefined;
  const invalidateUsage = (organizationId: string, changedAt?: number) => {
    if (
      usageWindow?.organizationId === organizationId &&
      (changedAt === undefined ||
        changedAt < usageWindow.until ||
        // A later-created session can label a backdated finish of a future-dated run.
        changedAt <= usageWindow.latestRunAt)
    )
      usageWindow = undefined;
  };
  return {
    invalidateUsage,
    /** Finished attempts in [since, until), in epoch milliseconds. Missing usage stays missing. */
    usage: (organizationId: string, since: number, until: number): Promise<UsageRow[]> =>
      run(async (tx) => {
        const cached =
          usageWindow?.organizationId === organizationId &&
          since >= usageWindow.since &&
          until >= usageWindow.until
            ? usageWindow
            : undefined;
        let retained = cached?.rows ?? [];
        if (retained.length && retained[0]!.createdAt < since)
          retained = retained.filter((row) => row.createdAt >= since);
        let latestRunAt = cached?.latestRunAt ?? -Infinity;
        const readSince = cached ? Math.max(since, cached.until) : since;
        if (cached && readSince >= until) {
          usageWindow = { organizationId, since, until, latestRunAt, rows: retained };
          return retained;
        }
        const earlier = alias(turnEvents, "earlier_finish");
        const rows = await tx
          .select({
            createdAt: sql<number>`${turnEvents.createdAt}`,
            userAgentId: turnRuns.userAgentId,
            harness: nativeSessions.harness,
            runCreatedAt: turnRuns.createdAt,
            data: sql`${turnEvents.data}`.mapWith(turnEvents.data),
          })
          // Keep this read bounded by the report window, not all events of the organization.
          .from(sql`${turnEvents} INDEXED BY turn_events_finished`)
          .innerJoin(turnRuns, eventRun)
          .leftJoin(
            nativeSessions,
            and(
              eq(nativeSessions.organizationId, turnRuns.organizationId),
              eq(nativeSessions.sessionId, turnRuns.sessionId),
              eq(nativeSessions.userAgentId, turnRuns.userAgentId),
              // Only the current epoch's harness is stored. A replacement is not historical evidence.
              eq(nativeSessions.epoch, turnRuns.epoch),
              lte(nativeSessions.createdAt, turnRuns.createdAt),
            ),
          )
          .where(
            and(
              eq(turnEvents.organizationId, organizationId),
              sql`${turnEvents.kind} = 'turn_finished'`,
              gte(turnEvents.createdAt, readSince),
              lt(turnEvents.createdAt, until),
              // Duplicate finish events must not count again, even in a later report window.
              notExists(
                tx
                  .select({ seq: earlier.seq })
                  .from(earlier)
                  .where(
                    and(
                      eq(earlier.organizationId, turnEvents.organizationId),
                      eq(earlier.turnId, turnEvents.turnId),
                      eq(earlier.attempt, turnEvents.attempt),
                      eq(earlier.kind, "turn_finished"),
                      lt(earlier.seq, turnEvents.seq),
                    ),
                  ),
              ),
            ),
          )
          .orderBy(asc(turnEvents.createdAt), asc(position))
          .all();
        const added = rows.map(({ data, runCreatedAt, ...row }) => {
          latestRunAt = Math.max(latestRunAt, runCreatedAt);
          // SAFETY: append pairs this kind with its canonical turn_finished data.
          const { usage, harness } = data as TurnEventData["turn_finished"];
          return { ...row, harness: harness ?? row.harness, ...(usage !== undefined && { usage }) };
        });
        let result = retained;
        if (added.length) result = retained.length ? retained.concat(added) : added;
        usageWindow = { organizationId, since, until, latestRunAt, rows: result };
        return result;
      }),
    /** Newest local append position of this agent, or "0" before its first event. */
    cursor: async (organizationId: string, userAgentId: string) => {
      const key = cacheKey(organizationId, userAgentId);
      const known = newest.get(key);
      if (known !== undefined) return String(known);
      return run(async (tx) => {
        const row = await tx
          .select({ position: max(position) })
          .from(turnEvents)
          .innerJoin(turnRuns, eventRun)
          .where(ofAgent(organizationId, userAgentId))
          .get();
        const value = Number(row?.position ?? 0);
        newest.set(key, value);
        return String(value);
      });
    },
    /** Across sessions, in append order, after an exclusive cursor through an inclusive cursor. */
    forAgent: (
      organizationId: string,
      userAgentId: string,
      input: {
        after?: string;
        through?: string;
        limit?: number;
        reflection?: { after: string; quietTurns: number };
      } = {},
    ) =>
      run(async (tx) => {
        const rows = await tx
          .select({
            event: turnEvents,
            position,
            // A completed quiet attempt may have been omitted, not shown. Only unfinished
            // slices prove their opening was included in an earlier committed review.
            openingReviewed: input.reflection
              ? sql<boolean>`EXISTS (
                  SELECT 1 FROM turn_events prior
                  WHERE prior.organization_id = ${turnEvents.organizationId}
                    AND prior.turn_id = ${turnEvents.turnId}
                    AND prior.attempt = ${turnEvents.attempt}
                    AND prior.rowid <= ${cursorPosition(input.reflection.after)}
                ) AND NOT EXISTS (
                  SELECT 1 FROM turn_events finished
                  WHERE finished.organization_id = ${turnEvents.organizationId}
                    AND finished.turn_id = ${turnEvents.turnId}
                    AND finished.attempt = ${turnEvents.attempt}
                    AND finished.kind = 'turn_finished'
                    AND finished.rowid <= ${cursorPosition(input.reflection.after)}
                )`.mapWith(Boolean)
              : sql<boolean>`0`.mapWith(Boolean),
          })
          .from(turnEvents)
          .innerJoin(turnRuns, eventRun)
          .where(
            and(
              ofAgent(organizationId, userAgentId),
              gt(position, cursorPosition(input.after ?? "0")),
              input.through === undefined
                ? undefined
                : lte(position, cursorPosition(input.through)),
              input.reflection
                ? sql`(${turnEvents.turnId}, ${turnEvents.attempt}) NOT IN (
                    SELECT turn_id, attempt FROM (
                      SELECT e.turn_id, e.attempt,
                        row_number() OVER (ORDER BY min(e.rowid)) AS quiet_number
                      FROM turn_events e
                      JOIN turn_runs r USING (organization_id, turn_id, attempt)
                      WHERE e.organization_id = ${organizationId}
                        AND r.user_agent_id = ${userAgentId}
                        AND e.rowid > ${cursorPosition(input.reflection.after)}
                        ${input.through === undefined ? sql`` : sql`AND e.rowid <= ${cursorPosition(input.through)}`}
                        AND substr(r.envelope, 1, 6) = '<turn '
                        AND instr(substr(r.envelope, 1, instr(r.envelope, '>')), ' session="subscription"') > 0
                        AND instr(substr(r.envelope, 1, instr(r.envelope, '>')), ' kind="unattended"') > 0
                      GROUP BY e.turn_id, e.attempt
                      HAVING sum(e.kind = 'turn_finished') > 0
                        AND sum(
                          e.kind IN ('note', 'request', 'output', 'error', 'input_submitted', 'input_consumed')
                          OR (e.kind = 'tool_completed' AND json_extract(e.data, '$.status') = 'failed')
                          OR (e.kind = 'tool_started' AND NOT EXISTS (
                            SELECT 1 FROM turn_events c
                            WHERE c.organization_id = e.organization_id
                              AND c.turn_id = e.turn_id AND c.attempt = e.attempt
                              AND c.item_id IS e.item_id AND c.kind = 'tool_completed'
                              AND c.seq > e.seq
                              ${input.through === undefined ? sql`` : sql`AND c.rowid <= ${cursorPosition(input.through)}`}
                          ))
                          OR (e.kind = 'turn_finished' AND (
                            json_extract(e.data, '$.status') IS NOT 'completed'
                            OR coalesce(json_extract(e.data, '$.outcome'), 'silent') <> 'silent'))
                        ) = 0
                    ) WHERE quiet_number > ${input.reflection.quietTurns}
                  )`
                : undefined,
            ),
          )
          .orderBy(asc(position))
          .limit(input.limit ?? 1000)
          .all();
        return {
          events: rows.map((row) => ({
            ...eventView(row.event),
            cursor: String(row.position),
            openingReviewed: row.openingReviewed,
          })),
          nextCursor: rows.length ? String(rows.at(-1)!.position) : null,
        };
      }),
    /** Whether advancing this range would cross unfinished non-housekeeping evidence. */
    hasUnfinishedEvidence: (
      organizationId: string,
      userAgentId: string,
      after: string,
      through: string,
    ) =>
      run(async (tx) => {
        const row = await tx.get<[number]>(sql`
          SELECT EXISTS (
            SELECT 1 FROM turn_events e
            JOIN turn_runs r USING (organization_id, turn_id, attempt)
            WHERE e.organization_id = ${organizationId}
              AND r.user_agent_id = ${userAgentId}
              AND e.rowid > ${cursorPosition(after)} AND e.rowid <= ${cursorPosition(through)}
              AND NOT (
                substr(r.envelope, 1, 6) = '<turn ' AND (
                  instr(substr(r.envelope, 1, instr(r.envelope, '>')), ' session="routine"') > 0
                  OR instr(substr(r.envelope, 1, instr(r.envelope, '>')), ' session="memory"') > 0
                  OR instr(substr(r.envelope, 1, instr(r.envelope, '>')), ' handoff="true"') > 0
                )
              )
              AND NOT EXISTS (
                SELECT 1 FROM turn_events f
                WHERE f.organization_id = e.organization_id
                  AND f.turn_id = e.turn_id AND f.attempt = e.attempt
                  AND f.kind = 'turn_finished' AND f.rowid <= ${cursorPosition(through)}
              )
          )`);
        return Boolean(row[0]);
      }),
    /** The latest keeper sessions, including unfinished starts, for restart-safe burst limits. */
    recentReflections: (organizationId: string, userAgentId: string) =>
      run(async (tx) =>
        tx
          .select({
            turnId: turnRuns.turnId,
            createdAt: sql<number>`max(${turnRuns.createdAt})`.mapWith(Number),
          })
          .from(turnRuns)
          .where(
            and(
              eq(turnRuns.organizationId, organizationId),
              eq(turnRuns.userAgentId, userAgentId),
              sql`substr(${turnRuns.envelope}, 1, 6) = '<turn '`,
              sql`instr(substr(${turnRuns.envelope}, 1, instr(${turnRuns.envelope}, '>')), ' session="memory"') > 0`,
            ),
          )
          .groupBy(turnRuns.turnId)
          .orderBy(sql`max(${turnRuns.createdAt}) DESC`, sql`${turnRuns.turnId} DESC`)
          .limit(3)
          .all(),
      ),
    /**
     * The agent's turn_finished events after an exclusive cursor through an inclusive cursor, in
     * append order, each with its attempt's opening envelope tag: what the memory review check
     * reads, with a structured work-evidence flag but without transcript text or envelope bodies.
     */
    finishedForAgent: (
      organizationId: string,
      userAgentId: string,
      input: { after: string; through: string },
    ) =>
      run(async (tx) => {
        const evidence = alias(turnEvents, "reflection_evidence");
        const rows = await tx
          .select({
            turnId: turnEvents.turnId,
            attempt: turnEvents.attempt,
            data: turnEvents.data,
            createdAt: turnEvents.createdAt,
            opening: sql<string>`substr(${turnRuns.envelope}, 1, instr(${turnRuns.envelope}, '>'))`,
            work: exists(
              tx
                .select({ turnId: evidence.turnId })
                .from(evidence)
                .where(
                  and(
                    eq(evidence.organizationId, turnEvents.organizationId),
                    eq(evidence.turnId, turnEvents.turnId),
                    eq(evidence.attempt, turnEvents.attempt),
                    lte(evidence.seq, turnEvents.seq),
                    sql`${evidence}.rowid > ${cursorPosition(input.after)}`,
                    or(
                      inArray(evidence.kind, ["request", "error"]),
                      and(
                        eq(evidence.kind, "output"),
                        sql`json_extract(${evidence.data}, '$.kind') IN ('record', 'request')`,
                      ),
                    ),
                  ),
                ),
            ).mapWith(Boolean),
          })
          .from(turnEvents)
          .innerJoin(turnRuns, eventRun)
          .where(
            and(
              ofAgent(organizationId, userAgentId),
              eq(turnEvents.kind, "turn_finished"),
              gt(position, cursorPosition(input.after)),
              lte(position, cursorPosition(input.through)),
            ),
          )
          .orderBy(asc(position))
          .all();
        return rows.map(({ data, ...row }) => {
          // SAFETY: the query returns only turn_finished rows, which append writes with this shape.
          const end = data as TurnEventData["turn_finished"];
          return {
            ...row,
            status: end.status,
            outcome: end.outcome,
            ...(end.memoryRequired && { memoryRequired: end.memoryRequired }),
          };
        });
      }),
    /**
     * Appends events to an attempt with the next sequence numbers of the turn, so that the
     * numbers have no gaps across attempts.
     */
    append: (
      organizationId: string,
      turn: { turnId: string; attempt: number },
      events: NewTurnEvent[],
      now: number,
    ) => {
      if (!events.length) return Promise.resolve([]);
      const turnKey = cacheKey(organizationId, turn.turnId);
      const appended = run(async (tx) => {
        if (events.some((event) => event.kind === "turn_finished"))
          invalidateUsage(organizationId, now);
        const attempt = and(
          eq(turnRuns.organizationId, organizationId),
          eq(turnRuns.turnId, turn.turnId),
          eq(turnRuns.attempt, turn.attempt),
        );
        const runRow = (
          await tx
            .update(turnRuns)
            .set({ eventCount: sql`${turnRuns.eventCount} + ${events.length}` })
            .where(attempt)
            .returning({ userAgentId: turnRuns.userAgentId })
            .all()
        ).at(0);
        if (!runRow) throw new Error("Turn attempt not found.");
        const start =
          lastSeq.get(turnKey) ??
          (
            await tx
              .select({ seq: max(turnEvents.seq) })
              .from(turnEvents)
              .where(ofTurn(organizationId, turn.turnId))
              .get()
          )?.seq ??
          0;
        // Set before the commit, so the next append reads it; a failed append forgets it below.
        if (lastSeq.size >= 1_000) lastSeq.clear();
        lastSeq.set(turnKey, start + events.length);
        const rows = events.map((event, index) => ({
          organizationId,
          turnId: turn.turnId,
          seq: start + index + 1,
          attempt: turn.attempt,
          kind: event.kind,
          itemId: event.itemId ?? null,
          data: event.data,
          createdAt: now,
        }));
        const inserted = await tx
          .insert(turnEvents)
          .values(rows)
          .returning({ position: sql<number>`rowid` })
          .all();
        return {
          key: cacheKey(organizationId, runRow.userAgentId),
          position: Math.max(...inserted.map((row) => row.position)),
          views: rows.map(eventView),
        };
      });
      // The rolled-back rows never got their numbers: read the last one again next time.
      appended.catch(() => lastSeq.delete(turnKey));
      return appended.then(({ key, position, views }) => {
        // Set after the commit: a rolled-back append leaves the known position as it was.
        newest.set(key, Math.max(position, newest.get(key) ?? 0));
        return views;
      });
    },
    /**
     * Deletes the events and attempts of turns whose every attempt here
     * finished before `cutoff`, `batchTurns` turns per transaction. Keeps each agent's newest turn
     * and its last appended event, so that append positions and transcript cursors never go
     * back. A turn with an unfinished attempt (live, or lost before its end) is never deleted.
     * Returns how many turns went, and when the next turn end crosses the cutoff, or null.
     */
    pruneFinished: async (
      cutoff: number,
      keepTurnIds: readonly { organizationId: string; turnId: string }[],
      batchTurns = 20,
    ) => {
      if (!Number.isSafeInteger(batchTurns) || batchTurns <= 0)
        throw new RangeError("batchTurns must be a positive safe integer.");
      let deleted = 0;
      for (;;) {
        const batch = await run(async (tx) => {
          const turns = await tx.all<[string, string]>(sql`
            SELECT DISTINCT e.organization_id, e.turn_id FROM turn_events e
            WHERE e.kind = 'turn_finished' AND e.created_at < ${cutoff}
              AND NOT EXISTS (
                SELECT 1 FROM turn_runs r
                WHERE r.organization_id = e.organization_id AND r.turn_id = e.turn_id
                  AND NOT EXISTS (
                    SELECT 1 FROM turn_events f
                    WHERE f.organization_id = r.organization_id AND f.turn_id = r.turn_id
                      AND f.attempt = r.attempt AND f.kind = 'turn_finished'))
              AND NOT EXISTS (
                SELECT 1 FROM turn_events n
                WHERE n.organization_id = e.organization_id AND n.turn_id = e.turn_id
                  AND n.kind = 'turn_finished' AND n.created_at >= ${cutoff})
              AND (e.organization_id, e.turn_id) NOT IN (
                SELECT organization_id, turn_id FROM (
                  SELECT organization_id, turn_id, max(created_at) FROM turn_runs
                  GROUP BY organization_id, user_agent_id)
                UNION ALL
                SELECT organization_id, turn_id FROM (
                  SELECT r.organization_id, r.turn_id, max(t.rowid)
                  FROM turn_runs r JOIN turn_events t USING (organization_id, turn_id, attempt)
                  GROUP BY r.organization_id, r.user_agent_id))
              ${
                keepTurnIds.length
                  ? sql`AND (e.organization_id, e.turn_id) NOT IN (VALUES ${sql.join(
                      keepTurnIds.map(
                        ({ organizationId, turnId }) => sql`(${organizationId}, ${turnId})`,
                      ),
                      sql`, `,
                    )})`
                  : sql``
              }
            ORDER BY e.created_at
            LIMIT ${batchTurns}`);
          if (turns.length) {
            const pairs = sql.join(
              turns.map(([organizationId, turnId]) => sql`(${organizationId}, ${turnId})`),
              sql`, `,
            );
            await tx.run(
              sql`DELETE FROM turn_events WHERE (organization_id, turn_id) IN (VALUES ${pairs})`,
            );
            await tx.run(
              sql`DELETE FROM turn_runs WHERE (organization_id, turn_id) IN (VALUES ${pairs})`,
            );
            for (const [organizationId, turnId] of turns)
              lastSeq.delete(cacheKey(organizationId, turnId));
            for (const [organizationId] of turns) invalidateUsage(organizationId);
          }
          if (turns.length === batchTurns) return { count: turns.length, next: undefined };
          const next = await tx.get<[number | null]>(sql`
            SELECT min(created_at) FROM turn_events
            WHERE kind = 'turn_finished' AND created_at >= ${cutoff}`);
          // min() always returns one row.
          return { count: turns.length, next: next[0] };
        });
        deleted += batch.count;
        if (batch.next !== undefined) return { deleted, nextFinishedAt: batch.next };
      }
    },
    /** Events with seq greater than after, oldest first. */
    list: (organizationId: string, turnId: string, after = 0, limit = 1000) =>
      run(async (tx) =>
        (
          await tx
            .select()
            .from(turnEvents)
            .where(and(ofTurn(organizationId, turnId), gt(turnEvents.seq, after)))
            .orderBy(asc(turnEvents.seq))
            .limit(limit)
            .all()
        ).map(eventView),
      ),
    /** Every event of the turn with one of these kinds, oldest first. */
    ofKinds: <K extends TurnEventKind>(organizationId: string, turnId: string, kinds: K[]) =>
      run(async (tx) =>
        (
          await tx
            .select()
            .from(turnEvents)
            .where(and(ofTurn(organizationId, turnId), inArray(turnEvents.kind, kinds)))
            .orderBy(asc(turnEvents.seq))
            .all()
        ).map(
          // SAFETY: the query returns only rows of the requested kinds.
          (row) => eventView(row) as Extract<TurnEventView, { kind: K }>,
        ),
      ),
    /**
     * The tool calls of the attempt that never finished, by title. replayable: each one is a
     * single Substrate tool call, so running it again cannot leave a partial change.
     */
    unfinishedTools: (organizationId: string, turn: { turnId: string; attempt: number }) =>
      run(async (tx) => {
        const rows = await tx
          .select({ kind: turnEvents.kind, itemId: turnEvents.itemId, data: turnEvents.data })
          .from(turnEvents)
          .where(
            and(
              ofTurn(organizationId, turn.turnId),
              eq(turnEvents.attempt, turn.attempt),
              inArray(turnEvents.kind, ["tool_started", "tool_completed"]),
            ),
          )
          .orderBy(asc(turnEvents.seq))
          .all();
        const started = new Map<string | null, TurnEventData["tool_started"]>();
        for (const row of rows) {
          if (row.kind === "tool_started")
            // SAFETY: append pairs each kind with its data shape.
            started.set(row.itemId, row.data as TurnEventData["tool_started"]);
          else started.delete(row.itemId);
        }
        const open = [...started.values()];
        return {
          titles: open.map((tool) => tool.title),
          replayable: open.every((tool) => tool.hostTool === true),
        };
      }),
  };
}
