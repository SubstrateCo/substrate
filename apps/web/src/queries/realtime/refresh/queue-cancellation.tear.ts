import { createWorkQueue, type WorkJob } from "./work-queue";
import { assert, choice, host, test } from "@anomaly/tear/mbt";
import { Effect } from "effect";

type Action = { op: "flush" | "sync" | "clear" | "preempt" };

function open() {
  return {
    queue: createWorkQueue(),
    jobs: new Set<WorkJob>(),
    gate: Promise.withResolvers<void>(),
  };
}

const refresh = host({
  open,
  async act({ queue, jobs, gate }: ReturnType<typeof open>, { op }: Action) {
    if (op === "clear" || op === "preempt") {
      if (op === "clear") queue.clear();
      else void queue.preempt("revoke", () => Effect.void);
      assert(
        [...jobs].every((job) => job.cancelled()),
        "old-work-cancelled",
      );
      assert(!queue.pending("flush") && !queue.pending("sync"), "no-old-work-pending");
      return null;
    }
    await queue.enqueue(op, (job) =>
      Effect.gen(function* () {
        jobs.add(job);
        if (op === "flush") job.detach(Effect.promise(() => gate.promise));
        else yield* Effect.promise(() => Promise.resolve().then(() => jobs.delete(job)));
      }),
    );
    return null;
  },
  observe: () => ({}),
  close({ gate }: ReturnType<typeof open>) {
    gate.resolve();
  },
});

export default test<Action, Record<string, never>, { refresh: typeof refresh }>({
  id: "refresh-queue-cancellation",
  maxSteps: 10,
  concurrency: 2,
  hosts: { refresh },
  state: () => ({}),
  choices: () =>
    (["flush", "sync", "clear", "preempt"] as const).map((op) => choice<Action>({ op })),
  act(w, action) {
    w.hosts.refresh.send(action);
  },
});
