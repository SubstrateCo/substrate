import { agentRequests } from "../../../schema";
import { subscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { insertTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { finishTurn } from "../host/lifecycle/finish";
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

test.each(["observe", "report", "propose", "act"] as const)(
  "a %s subscription still receives events after repeated silent turns",
  async (level) => {
    const x = await subscriptionFixture(f);
    const subscription = await x.subscribe({
      scope: "record",
      recordId: x.task.entityId,
      level,
      instructions: "Watch it.",
    });
    const at = clock();
    // Exceed the former ten-silent-turn pause threshold.
    for (let index = 0; index < 11; index++) {
      const turn = await insertTurn(f.db, x.agent, x.turnIn(subscription));
      await x.run((tx) =>
        finishTurn(tx, turn, { status: "completed", outcome: "silent" }, null, at()),
      );
    }
    expect(await x.reload(subscription)).toMatchObject({ status: "active", pauseReason: null });

    await f.forActor(f.alice).tasks.update(x.task.entityId, { title: "Needs attention now" });
    const items = await x.items();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      status: "pending",
      sourceRef: { source: "subscription_event", subscriptionId: subscription.id },
    });
  },
);

test.each(["propose", "act"] as const)(
  "declined proposals preserve the owner's %s subscription level",
  async (level) => {
    const x = await subscriptionFixture(f);
    const subscription = await x.subscribe({
      scope: "record",
      recordId: x.task.entityId,
      level,
      instructions: "Keep the task tidy.",
    });
    const spec = x.turnIn(subscription);
    const at = clock();
    // Exceed the former three-decline demotion threshold.
    for (let index = 0; index < 4; index++) {
      const proposal = await x.propose(
        "delete_records",
        { requestId: crypto.randomUUID(), recordType: "task", recordIds: [x.task.entityId] },
        spec,
      );
      const now = at();
      await x.run((tx) => declineProposalInTransaction(tx, x.owner, proposal, now));
      const [decided] = await f.db
        .select()
        .from(agentRequests)
        .where(eq(agentRequests.id, proposal));
      expect(decided).toMatchObject({
        outcome: { status: "declined" },
        resolvedAt: now,
        resolvedByUserId: x.owner.userId,
      });
    }
    expect(await x.reload(subscription)).toMatchObject({ level, status: "active" });
  },
);
