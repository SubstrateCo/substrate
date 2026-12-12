import { attempt, createWorkQueue } from "./work-queue";
import { choice, expect, host, test } from "@anomaly/tear/mbt";

type Action = { op: "throw" | "reject" | "refresh" };

const queue = host<ReturnType<typeof createWorkQueue>, Action, string, boolean>({
  open: createWorkQueue,
  async act(work, { op }) {
    const failure = new Error("refresh failed");
    try {
      await work.enqueue(op === "refresh" ? "access" : "flush", () => {
        if (op === "throw") throw failure;
        return attempt(() => (op === "reject" ? Promise.reject(failure) : Promise.resolve()));
      });
      return "complete";
    } catch (error) {
      if (error !== failure) throw error;
      return "failed";
    }
  },
  observe: (work) => Boolean(work.pending("flush") || work.pending("access")),
});

export default test<Action, undefined, { queue: typeof queue }>({
  id: "refresh-queue",
  hosts: { queue },
  maxSteps: 10,
  concurrency: 2,
  choices: () => [
    choice<Action>({ op: "refresh" }),
    choice<Action>({ op: "reject" }),
    choice<Action>({ op: "throw" }),
  ],
  act(w, action) {
    w.hosts.queue.send(action);
  },
  reply(_w, sent, result) {
    expect(result, "job-outcome").toEqual(sent.action.op === "refresh" ? "complete" : "failed");
  },
  check(w) {
    expect(w.snapshots.queue, "settled-jobs-leave-queue").toEqual(false);
  },
});
