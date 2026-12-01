import { subscriptionNoise } from "@substrate/contracts/agent-work";

import { agentRequests, agentSubscriptions } from "../../../schema";
import { setupDatabase } from "../../../testing/database";
import { subscriptionFixture } from "../../../testing/subscriptions";
import { insertTurn } from "../../../testing/turns";
import { finishTurn } from "../host/finish";
import { declineProposalInTransaction } from "../requests/decisions";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

/** Times one second apart after the subscription's start, so that their order is fixed. */
function clock() {
  const start = Date.now() + 1_000;
  let tick = 0;
  return () => new Date(start + ++tick * 1_000);
}

test("a report subscription pauses as quiet after its last turns all ended silent", async () => {
  const x = await subscriptionFixture(f);
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    instructions: "Watch it.",
  });
  const at = clock();
  const finish = async (outcome: "silent" | "replied") => {
    const turn = await insertTurn(f.db, x.agent, x.turnIn(subscription));
    await x.run((tx) => finishTurn(tx, turn, { status: "completed", outcome }, null, at()));
  };
  await finish("replied");
  for (let index = 1; index < subscriptionNoise.quietTurns; index++) await finish("silent");
  // The earlier reply is one of the last turns, so the subscription stays active.
  expect(await x.reload(subscription)).toMatchObject({ status: "active", pauseReason: null });

  await finish("silent");
  expect(await x.reload(subscription)).toMatchObject({ status: "paused", pauseReason: "quiet" });
});

test("an observe subscription never pauses as quiet", async () => {
  const x = await subscriptionFixture(f);
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    level: "observe",
    instructions: "Watch it.",
  });
  const at = clock();
  for (let index = 0; index < subscriptionNoise.quietTurns; index++) {
    const turn = await insertTurn(f.db, x.agent, x.turnIn(subscription));
    await x.run((tx) =>
      finishTurn(tx, turn, { status: "completed", outcome: "silent" }, null, at()),
    );
  }
  expect(await x.reload(subscription)).toMatchObject({ status: "active" });
});

async function declining() {
  const x = await subscriptionFixture(f);
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    level: "act",
    instructions: "Keep the task tidy.",
  });
  const spec = x.turnIn(subscription);
  const decline = async (now: Date) => {
    const proposal = await x.propose(
      "delete_record",
      { requestId: crypto.randomUUID(), recordId: x.task.entityId },
      spec,
    );
    await x.run((tx) => declineProposalInTransaction(tx, x.owner, proposal, now));
    return proposal;
  };
  return { ...x, subscription, decline };
}

test("declined proposals in a row lower the subscription's level one step", async () => {
  const x = await declining();
  const at = clock();
  for (let index = 1; index < subscriptionNoise.declinedProposals; index++) await x.decline(at());
  expect((await x.reload(x.subscription)).level).toBe("act");

  await x.decline(at());
  const demoted = await x.reload(x.subscription);
  expect(demoted.level).toBe("propose");
  // Proposals declined before the demotion no longer count.
  await x.decline(at());
  expect((await x.reload(x.subscription)).level).toBe("propose");
});

test("a decision and the demotion it causes share one clock, so that decision counts only once", async () => {
  const x = await declining();
  const at = clock();
  for (let index = 1; index < subscriptionNoise.declinedProposals; index++) await x.decline(at());
  const instant = at();
  const last = await x.decline(instant);
  const [decided] = await f.db.select().from(agentRequests).where(eq(agentRequests.id, last));
  const [demoted] = await f.db
    .select()
    .from(agentSubscriptions)
    .where(eq(agentSubscriptions.id, x.subscription.id));
  expect(decided!.resolvedAt).toEqual(instant);
  expect(demoted).toMatchObject({ level: "propose", noiseSince: instant });
  // Two more declines after the demotion are not yet a streak of three.
  await x.decline(at());
  await x.decline(at());
  expect((await x.reload(x.subscription)).level).toBe("propose");
  await x.decline(at());
  expect((await x.reload(x.subscription)).level).toBe("report");
});
