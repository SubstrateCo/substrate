import { hostFixture } from "../../../testing/agent-work/host";
import { freshDatabase } from "../../../testing/database/database";
import { startTurn } from "../host/lifecycle/lifecycle";
import { createRoutine, requireRoutine, updateRoutine } from "./routines";
import { fireDueRoutines } from "./scheduler";
import { assert, choice, host, test } from "@anomaly/tear/mbt";

const now = new Date("2026-03-07T09:00:00Z");

async function open() {
  const x = await hostFixture(await freshDatabase());
  const routine = await x.run((tx) =>
    createRoutine(
      tx,
      x.owner,
      x.agent.agentId,
      {
        name: "Digest",
        prompt: "Summarize the day.",
        cron: "* * * * *",
        timezone: "UTC",
        enabled: true,
        destination: null,
        maxRuns: 1,
      },
      "owner",
      new Date(+now - 60_000),
    ),
  );
  await x.run((tx) => fireDueRoutines(tx, now));
  const [claim] = await x.claim({}, now);
  return { x, id: routine.id, turnId: claim!.turn.id };
}

type Action = { op: "pause" | "resume" | "claim" | "start" };
type Snapshot = { enabled: boolean; runs: number; scheduled: boolean; dropped: boolean };

const schedule = host<Awaited<ReturnType<typeof open>>, Action, null, Snapshot>({
  open,
  async act(app, { op }) {
    const { x, id, turnId } = app;
    if (op === "claim") {
      const [claim] = await x.claim({}, now);
      if (claim) app.turnId = claim.turn.id;
    } else if (op === "start") {
      if ((await x.turnRow(turnId)).status === "assigned")
        await x.run((tx) =>
          startTurn(tx, x.identity, turnId, { attempt: 1, droppedItemIds: [] }, now),
        );
    } else {
      await x.run(async (tx) =>
        updateRoutine(
          tx,
          await requireRoutine(tx, x.owner, id),
          { enabled: op === "resume" },
          "owner",
          now,
        ),
      );
    }
    return null;
  },
  async observe({ x, id }) {
    const row = await x.run((tx) => requireRoutine(tx, x.owner, id));
    return {
      enabled: row.enabled,
      runs: row.runsStarted,
      scheduled: row.nextFireAt !== null,
      dropped: (await x.items()).some((item) => item.status === "dropped"),
    };
  },
});

export default test<Action, null, { schedule: typeof schedule }>({
  id: "routine-schedule",
  hosts: { schedule },
  maxSteps: 8,
  concurrency: 2,
  state: () => null,
  choices({ snapshots: { schedule } }) {
    return [
      choice<Action>({ op: schedule.enabled ? "pause" : "resume" }),
      choice<Action>({ op: "claim" }),
      choice<Action>({ op: "start" }),
    ];
  },
  act(w, action) {
    w.hosts.schedule.send(action);
  },
  check({ snapshots: { schedule } }) {
    assert(!schedule.dropped, "pause-preserves-occurrence");
    assert(!schedule.runs || !schedule.scheduled, "spent-routine-has-no-next-fire");
  },
});
