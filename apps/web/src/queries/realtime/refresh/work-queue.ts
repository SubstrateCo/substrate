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
  detach(work: Promise<unknown>): void;
}

type Run = (job: WorkJob) => Promise<void>;

interface Entry {
  kind: WorkKind;
  run: Run;
  job: WorkJob & { cancel(): void };
  done: PromiseWithResolvers<void>;
  /** Ends the run's share of the work; detached work may continue. */
  release(): void;
}

/**
 * Work starts when it is the highest-priority queued work and no work of the same or higher
 * priority runs. Running lower-priority work never delays it. Dropped work resolves without running.
 */
export function createWorkQueue() {
  const queued: Entry[] = [];
  const running = new Set<Entry>();
  const live = new Set<Entry>();
  const entry = (kind: WorkKind, run: Run): Entry => {
    let cancelled = false;
    let outstanding = 1;
    const release = () => {
      if (--outstanding === 0) live.delete(created);
    };
    const created: Entry = {
      kind,
      run,
      job: {
        cancelled: () => cancelled,
        cancel() {
          cancelled = true;
        },
        detach(work) {
          outstanding++;
          if (!cancelled) live.add(created);
          void work.catch(() => {}).finally(release);
        },
      },
      done: Promise.withResolvers<void>(),
      release,
    };
    return created;
  };
  function drop(dropped: Entry) {
    dropped.job.cancel();
    dropped.done.resolve();
  }
  function start(started: Entry) {
    running.add(started);
    live.add(started);
    const settle = (finish: () => void) => {
      running.delete(started);
      started.release();
      finish();
      next();
    };
    let result: Promise<void>;
    try {
      result = started.run(started.job);
    } catch (error) {
      result = Promise.reject(error);
    }
    result.then(
      () => settle(() => started.done.resolve()),
      (error: Error) => settle(() => started.done.reject(error)),
    );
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
    for (const item of live) item.job.cancel();
    running.clear();
    live.clear();
    for (const dropped of queued.splice(0)) drop(dropped);
  }
  return {
    /** The promise of queued or running work of this kind. */
    pending(kind: WorkKind) {
      return [...running, ...queued].find((item) => item.kind === kind)?.done.promise;
    },
    /** Queues work after dropping the queued work it subsumes. */
    enqueue(kind: WorkKind, run: Run, supersedes: readonly WorkKind[] = []) {
      for (const dropped of queued.filter((item) => supersedes.includes(item.kind))) {
        queued.splice(queued.indexOf(dropped), 1);
        drop(dropped);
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
