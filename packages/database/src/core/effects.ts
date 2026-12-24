import type { ChangeObjectFieldAvailability } from "@substrate/contracts/objects/fields";
import { attentionHint, realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";

import type { AnalyticsEffect } from "./analytics";
import type { DatabaseExecutor } from "./executor";
import { recordOutbox, type OutboxBatch } from "./outbox/outbox";

type SchemaAudit = Pick<ChangeObjectFieldAvailability, "objectKey" | "action"> & {
  organizationId: string;
  actorEntityId: string;
  revision: number;
};

export interface Committed<T> {
  result: T;
  hints: RealtimeHint[];
  mail?: "sharing"[];
  /** Set when the work queued Web Push deliveries. */
  push?: true;
  /** Set when a routine's next run may have moved earlier: the scheduler checks again. */
  routines?: true;
  /** Set when the work queued wakes for external assistants: the wake worker runs. */
  wakes?: true;
  attentionDue?: true;
  outbox?: OutboxBatch;
  analytics?: AnalyticsEffect[];
  schemaAudits?: SchemaAudit[];
}

export class RepositoryEffects {
  private readonly hints = new Map<string, RealtimeHint>();
  private readonly mailKinds = new Set<"sharing">();
  private pushQueued = false;
  private routinesMoved = false;
  private wakesQueued = false;
  private attentionDue = false;
  private readonly analyticsEvents: AnalyticsEffect[] = [];
  private readonly schemaAudits: SchemaAudit[] = [];

  auditSchema(event: SchemaAudit) {
    this.schemaAudits.push(event);
  }

  track(event: AnalyticsEffect) {
    this.analyticsEvents.push(event);
  }

  /**
   * Records the unread notifications a write inserted. A recipient's `userId`, when known, also
   * hears that their attention changed in that workspace, in every workspace they have open.
   */
  async notify<T extends { organizationId: string; actorId: string; userId?: string | null }>(
    write: () => Promise<T[]>,
    push = true,
  ): Promise<T[]> {
    const inserted = await write();
    for (const row of inserted) {
      this.hint({
        audience: realtimeKeys.actor(row.organizationId, row.actorId),
        domain: "notifications",
      });
      if (row.userId) this.hint(attentionHint(row.userId, row.organizationId));
    }
    if (inserted.length && push) this.pushQueued = true;
    return inserted;
  }

  hint(hint: RealtimeHint) {
    this.hints.set(JSON.stringify(hint), hint);
  }

  replay(hints: Iterable<RealtimeHint>) {
    for (const hint of hints) this.hint(hint);
  }

  mail(kind: "sharing") {
    this.mailKinds.add(kind);
  }

  routinesChanged() {
    this.routinesMoved = true;
  }

  wakes() {
    this.wakesQueued = true;
  }

  threadDecisionDue() {
    this.attentionDue = true;
  }

  merge(effects: RepositoryEffects) {
    for (const hint of effects.hints.values()) this.hint(hint);
    for (const kind of effects.mailKinds) this.mail(kind);
    if (effects.pushQueued) this.pushQueued = true;
    if (effects.routinesMoved) this.routinesMoved = true;
    if (effects.wakesQueued) this.wakesQueued = true;
    if (effects.attentionDue) this.attentionDue = true;
    this.analyticsEvents.push(...effects.analyticsEvents);
    this.schemaAudits.push(...effects.schemaAudits);
  }

  committed<T>(result: T): Committed<T> {
    const committed: Committed<T> = {
      result,
      hints: [...this.hints.values()],
    };
    if (this.mailKinds.size) committed.mail = [...this.mailKinds];
    if (this.pushQueued) committed.push = true;
    if (this.routinesMoved) committed.routines = true;
    if (this.wakesQueued) committed.wakes = true;
    if (this.attentionDue) committed.attentionDue = true;
    if (this.analyticsEvents.length) committed.analytics = [...this.analyticsEvents];
    if (this.schemaAudits.length) committed.schemaAudits = [...this.schemaAudits];
    return committed;
  }
}

const collectors = new WeakMap<DatabaseExecutor, RepositoryEffects>();

export function collectedEffects(db: DatabaseExecutor) {
  return collectors.get(db);
}

export function effectsFor(db: DatabaseExecutor) {
  const effects = collectors.get(db);
  if (!effects) throw new Error("Repository writes must run inside commit().");
  return effects;
}

export function effectExecutor(db: DatabaseExecutor, effects: RepositoryEffects): DatabaseExecutor {
  if (collectors.get(db) === effects) return db;
  const executor = new Proxy(db, {
    get(target, property: keyof DatabaseExecutor) {
      if (property !== "transaction") return target[property];
      return async <T>(
        work: (tx: DatabaseExecutor) => Promise<T>,
        options?: Parameters<DatabaseExecutor["transaction"]>[1],
      ) => {
        const child = new RepositoryEffects();
        const result = await target.transaction((tx) => work(effectExecutor(tx, child)), options);
        effects.merge(child);
        return result;
      };
    },
  });
  collectors.set(executor, effects);
  return executor;
}

export async function commit<T>(
  db: DatabaseExecutor,
  work: (tx: DatabaseExecutor) => Promise<T>,
): Promise<Committed<T>> {
  const effects = new RepositoryEffects();
  let outbox: OutboxBatch | undefined;
  const result = await db.transaction(async (tx) => {
    const value = await work(effectExecutor(tx, effects));
    outbox = await recordOutbox(tx, effects.committed(value).hints);
    return value;
  });
  const committed = effects.committed(result);
  if (outbox) committed.outbox = outbox;
  return committed;
}

export function committedWrite<A extends unknown[], R>(
  write: (db: DatabaseExecutor, ...args: A) => Promise<R>,
) {
  return (db: DatabaseExecutor, ...args: A) => commit(db, (tx) => write(tx, ...args));
}

export type CommittedMethods<T, Reads extends keyof T> = {
  [P in keyof T]: P extends Reads
    ? T[P]
    : T[P] extends (...args: infer A) => Promise<infer R>
      ? (...args: A) => Promise<Committed<R>>
      : never;
};

export function commitWrites<T extends object, Reads extends keyof T>(
  repository: T,
  reads: readonly Reads[],
  run: <R>(work: (repository: T) => Promise<R>) => Promise<Committed<R>>,
): CommittedMethods<T, Reads> {
  type WriteResult = T[Exclude<keyof T, Reads>] extends (...args: never[]) => Promise<infer R>
    ? R
    : never;
  const result = { ...repository };
  const skipped = new Set<PropertyKey>(reads);
  // SAFETY: Object.keys lists the repository's own keys, so each is a key of T.
  for (const key of Object.keys(repository) as (keyof T)[]) {
    if (skipped.has(key)) continue;
    Object.defineProperty(result, key, {
      value: (...args: unknown[]) =>
        run((transactionRepository) => {
          // SAFETY: every unlisted method is an async write (CommittedMethods types others as
          // never); the wrapper forwards that method's original arguments unchanged.
          const method = transactionRepository[key] as (...args: unknown[]) => Promise<WriteResult>;
          return method.apply(transactionRepository, args);
        }),
    });
  }
  // SAFETY: reads are unchanged; every other method now returns its committed result through run.
  return result as CommittedMethods<T, Reads>;
}
