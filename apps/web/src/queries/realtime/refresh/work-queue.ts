import { Cause, Data, Effect, Exit, Fiber, Scope } from "effect";

/** Lower runs first. Work of equal priority runs in arrival order. */
const workPriority = {
  revoke: 0,
  access: 1,
  sync: 2,
  resync: 2,
  reconcile: 3,
  flush: 4,
} as const;

export type WorkKind = keyof typeof workPriority;

/** Running work stops its later steps once revocation or disposal cancels it. */
export interface WorkJob {
  cancelled(): boolean;
  /** Continues `work` after this job ends, still cancellable, without waiting for it. */
  detach(work: Effect.Effect<unknown, RefreshError>): void;
}

class RefreshError extends Data.TaggedError("RefreshError")<{ cause: unknown }> {}

/** Keep the original query or router error at the cache's Promise boundary. */
export function attempt<A>(run: () => Promise<A>) {
  return Effect.tryPromise({ try: run, catch: (cause) => new RefreshError({ cause }) });
}

type Run = (job: WorkJob) => Effect.Effect<void, RefreshError>;

interface Entry {
  kind: WorkKind;
  run: Run;
  done: PromiseWithResolvers<void>;
}

/**
 * Work starts when it is the highest-priority queued work and no work of the same or higher
 * priority runs. Running lower-priority work never delays it. Dropped work resolves without running.
 */
export function createWorkQueue() {
  const queued: Entry[] = [];
  const running = new Set<Entry>();
  // A detached refresh can outlive its queue slot, but never its cache generation.
  let scope = Scope.makeUnsafe();
  const entry = (kind: WorkKind, run: Run): Entry => ({
    kind,
    run,
    done: Promise.withResolvers<void>(),
  });
  function start(started: Entry) {
    running.add(started);
    const owner = scope;
    const fork = Effect.forkIn(owner, { startImmediately: true });
    const job: WorkJob = {
      cancelled: () => owner !== scope,
      detach(work) {
        Effect.runSync(fork(work));
      },
    };
    const fiber = Effect.runSync(fork(Effect.suspend(() => started.run(job))));
    fiber.addObserver((exit) => {
      running.delete(started);
      if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)) {
        const error = Cause.squash(exit.cause);
        started.done.reject(error instanceof RefreshError ? error.cause : error);
      } else started.done.resolve();
      if (!job.cancelled()) next();
    });
  }
  function next() {
    if (!queued.length) return;
    const first = queued.reduce((best, candidate) =>
      workPriority[candidate.kind] < workPriority[best.kind] ? candidate : best,
    );
    const priority = workPriority[first.kind];
    if ([...running].some((item) => workPriority[item.kind] <= priority)) return;
    queued.splice(queued.indexOf(first), 1);
    start(first);
  }
  function clear() {
    const previous = scope;
    scope = Scope.makeUnsafe();
    running.clear();
    for (const dropped of queued.splice(0)) dropped.done.resolve();
    Effect.runFork(Scope.close(previous, Exit.void));
  }
  return {
    /** Replay runs outside the priority queue because each hint may enqueue more work. */
    current() {
      const owner = scope;
      return () => owner === scope;
    },
    schedule(ms: number, run: () => void) {
      const delayed = Effect.delay(Effect.sync(run), ms);
      const fiber = Effect.runSync(Effect.forkIn(delayed, scope, { startImmediately: true }));
      return () => {
        Effect.runFork(Fiber.interrupt(fiber));
      };
    },
    /** The promise of queued or running work of this kind. */
    pending(kind: WorkKind) {
      return [...running, ...queued].find((item) => item.kind === kind)?.done.promise;
    },
    /** Queues work after dropping the queued work it subsumes. */
    enqueue(kind: WorkKind, run: Run, supersedes?: (kind: WorkKind) => boolean) {
      if (supersedes) {
        let kept = 0;
        for (const item of queued) {
          if (supersedes(item.kind)) item.done.resolve();
          else queued[kept++] = item;
        }
        queued.length = kept;
      }
      const added = entry(kind, run);
      queued.push(added);
      next();
      return added.done.promise;
    },
    /** Cancels running and detached work, drops queued work, and starts this work at once. */
    preempt(kind: WorkKind, run: Run) {
      clear();
      const started = entry(kind, run);
      start(started);
      return started.done.promise;
    },
    clear,
  };
}
