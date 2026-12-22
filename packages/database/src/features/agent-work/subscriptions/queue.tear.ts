import { ConflictError } from "../../../errors";
import { subscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { freshDatabase } from "../../../testing/database/database";
import { updateSubscription } from "./subscriptions";
import { assert, choice, host, test } from "@anomaly/tear/mbt";

type Action = { op: "edit" | "pause" | "resume" | "revise" };

async function open() {
  const x = await subscriptionFixture(await freshDatabase());
  const watch = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    instructions: "Report title changes.",
    groups: ["content"],
    changedFields: ["title"],
  });
  await x.alice.tasks.update(x.task.entityId, { title: "Ready" });
  return { x, watch };
}

type Snapshot = { paused: boolean; revision: number; pending: (number | null)[] };
const queue = host<Awaited<ReturnType<typeof open>>, Action, null, Snapshot>({
  open,
  async act({ x, watch }, { op }) {
    const current = await x.reload(watch);
    if (op === "edit") {
      await x.alice.tasks.update(x.task.entityId, { title: `Launch ${current.eventsMatched}` });
    } else {
      const changes =
        op === "revise"
          ? { instructions: `Check title changes for brief ${current.revision}.` }
          : { paused: op === "pause" };
      try {
        await x.run((tx) => updateSubscription(tx, current, changes, "owner"));
      } catch (error) {
        if (!(error instanceof ConflictError)) throw error;
        const latest = await x.reload(watch);
        assert(
          latest.revision !== current.revision || latest.status !== current.status,
          "conflict-requires-concurrent-edit",
        );
      }
    }
    return null;
  },
  async observe({ x, watch }) {
    const current = await x.reload(watch);
    const pending = (await x.items()).flatMap(({ status, sourceRef }) =>
      status === "pending" && sourceRef.source === "subscription_event"
        ? [sourceRef.revision ?? null]
        : [],
    );
    return { paused: current.status === "paused", revision: current.revision, pending };
  },
});

export default test<Action, undefined, { queue: typeof queue }>({
  id: "subscription-queue",
  hosts: { queue },
  concurrency: 2,
  maxSteps: 8,
  choices({ snapshots: { queue } }) {
    return [
      choice<Action>({ op: "edit" }, 2),
      choice<Action>({ op: queue.paused ? "resume" : "pause" }),
      choice<Action>({ op: "revise" }),
    ];
  },
  act(w, action) {
    w.hosts.queue.send(action);
  },
  check({ snapshots: { queue } }) {
    assert(
      !queue.paused || queue.pending.length === 0,
      "paused-watch-has-no-pending-observations",
      JSON.stringify(queue),
    );
    assert(
      queue.pending.every((revision) => revision === queue.revision),
      "only-current-brief-is-queued",
    );
  },
});
