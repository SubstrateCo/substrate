import { sessionKeys } from "@substrate/contracts/agent-work";

import { agentRoutines } from "../../../schema";
import { hostWork } from "../../../testing/agent-work/agent-work";
import { hostFixture } from "../../../testing/agent-work/host";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries, selectsFrom } from "../../../testing/queries";
import { createAgentRepository } from "../../agents/repository";
import { createRoutine } from "../routines/routines";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function claimedTurn(shared = false) {
  const x = await hostFixture(f);
  const destination = shared
    ? await x.alice.createConversation({
        kind: "channel",
        name: "Shared work",
        agentIds: [x.agent.agentId],
      })
    : x.dm;
  await x.alice.sendMessage(destination.id, `Start @[agent:${x.agent.actorId}]`);
  const [claimed] = await x.claim();
  const host = await hostWork(f.db, x.agent.identity);
  const start = () => host.start(claimed!.turn.id, { attempt: 1, droppedItemIds: [] });
  const agents = <T>(work: (repository: ReturnType<typeof createAgentRepository>) => Promise<T>) =>
    x.run((tx) => work(createAgentRepository(tx, "alice")));
  const disable = () =>
    agents((repository) => repository.updateAgent({ id: x.agent.agentId, enabled: false }));
  return { ...x, destination, claimed: claimed!, start, agents, disable };
}

test("disabling the agent stops its running turn", async () => {
  const x = await claimedTurn();
  await x.start();
  await x.disable();
  expect(await x.turnRow(x.claimed.turn.id)).toMatchObject({
    status: "stopping",
    interruption: "stop",
  });
});

test("disabling the agent puts a turn that never started back; its work waits", async () => {
  const x = await claimedTurn();
  await x.disable();
  expect((await x.turnRow(x.claimed.turn.id)).status).toBe("cancelled");
  const [item] = await x.items();
  expect(item).toMatchObject({ status: "pending", turnId: null });
  expect(await x.claim()).toEqual([]);
});

test("deleting the agent ends its work: queued items drop and its routines stop", async () => {
  const x = await claimedTurn(true);
  await x.start();
  const routine = await x.run((tx) =>
    createRoutine(
      tx,
      x.owner,
      x.agent.agentId,
      {
        name: "Digest",
        prompt: "Summarize.",
        cron: "0 9 * * *",
        timezone: "UTC",
        enabled: true,
        destination: { conversationId: x.destination.id, threadId: null },
      },
      "owner",
    ),
  );
  const session = await x.session({ key: sessionKeys.routine(routine.id), kind: "routine" });
  const queued = await x.item(session, {
    source: "routine",
    routineId: routine.id,
    revision: 1,
    scheduledAt: new Date().toISOString(),
  });
  const other = await x.sibling("Other agent");
  const dm = await x.session({ key: sessionKeys.dm(crypto.randomUUID()), kind: "dm" }, other);
  const untouched = await x.item(dm, { source: "epoch", fromEpoch: 0 });
  const recorded = recordQueries();
  await createAgentRepository(recorded.db, "alice", undefined, f.orgA).deleteAgent(x.agent.agentId);
  expect((await x.turnRow(x.claimed.turn.id)).status).toBe("stopping");
  expect(await x.itemRow(queued.id)).toMatchObject({ status: "dropped", reason: "agent_deleted" });
  expect((await x.itemRow(untouched.id)).status).toBe("pending");
  expect(recorded.queries.some((query) => selectsFrom(query, "agent_work_items"))).toBe(false);
  const [stored] = await f.db.select().from(agentRoutines).where(eq(agentRoutines.id, routine.id));
  expect(stored!.enabled).toBe(false);
});

test("deleting the agent removes work tied to its deleted DM", async () => {
  const x = await claimedTurn();
  await x.start();
  await x.agents((repository) => repository.deleteAgent(x.agent.agentId));
  expect(await x.turnRow(x.claimed.turn.id)).toBeUndefined();
  expect(await x.alice.listConversations()).toEqual([]);
  expect(await x.claim()).toEqual([]);
});
