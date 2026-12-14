import { ConflictError } from "../../../../errors";
import { hostFixture } from "../../../../testing/agent-work/host";
import { freshDatabase } from "../../../../testing/database/database";
import { stopTurn } from "../../owner/commands";
import { progressTurn, recoverHeldTurn, startTurn } from "./lifecycle";
import { assert, choice, host, test } from "@anomaly/tear/mbt";

async function open() {
  const x = await hostFixture(await freshDatabase());
  await x.alice.sendMessage(x.dm.id, "Check the schedule");
  const [item] = await x.items();
  const at = item!.availableAt;
  const [claim] = await x.claim({}, at);
  const id = claim!.turn.id;
  await x.run((tx) => startTurn(tx, x.identity, id, { attempt: 1, droppedItemIds: [] }, at));
  await x.run((tx) =>
    progressTurn(
      tx,
      x.identity,
      id,
      {
        attempt: 1,
        consumedItemIds: [],
        usage: { totalTokens: 7 },
      },
      at,
    ),
  );
  return { x, id, at };
}

type Action = { op: "recover" | "stop" | "start"; attempt: number };
type Snapshot = { attempt: number; status: string; tokens: number; starts: number };
const turn = host<Awaited<ReturnType<typeof open>>, Action, null, Snapshot>({
  open,
  async act({ x, id, at }, { op, attempt }) {
    try {
      if (op === "stop") await x.run((tx) => stopTurn(tx, x.owner, id));
      if (op === "recover")
        await x.run((tx) =>
          recoverHeldTurn(tx, x.identity, id, { attempt, unfinishedTool: false }, at),
        );
      if (op === "start")
        await x.run((tx) => startTurn(tx, x.identity, id, { attempt, droppedItemIds: [] }, at));
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
    }
    return null;
  },
  async observe({ x, id }) {
    const row = await x.turnRow(id);
    return {
      attempt: row.attempt,
      status: row.status,
      tokens: row.goalTokens,
      starts: row.goalStarts,
    };
  },
});

export default test<Action, null, { turn: typeof turn }>({
  id: "retry-usage",
  hosts: { turn },
  concurrency: 2,
  maxSteps: 8,
  state: () => null,
  choices({
    snapshots: {
      turn: { attempt, status },
    },
  }) {
    const recover = choice<Action>({ op: "recover", attempt });
    if (status === "stopping") return [recover];
    if (status !== "assigned" && status !== "running") return [];
    return [
      recover,
      choice<Action>({ op: "stop", attempt }),
      choice<Action>({ op: "start", attempt }),
    ];
  },
  act(w, a) {
    w.hosts.turn.send(a);
  },
  check({ snapshots: { turn } }) {
    assert(turn.starts <= turn.attempt, "one-start-per-attempt");
    assert(turn.tokens <= 7, "charge-reported-usage-once", `charged ${turn.tokens} tokens`);
  },
});
