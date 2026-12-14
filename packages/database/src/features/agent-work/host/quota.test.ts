import { AccessDeniedError } from "../../../errors";
import { hostWork, ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { hostFixture } from "../../../testing/agent-work/host";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { quotaScope } from "./quota";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("quota reports require the owner's home device, organization and current harness", async () => {
  const x = await hostFixture(f);
  const input = {
    userAgentId: x.agent.agentId,
    harness: "claude" as const,
    connectionId: crypto.randomUUID(),
    snapshot: { pools: [] },
    receivedAt: new Date().toISOString(),
  };
  expect(await quotaScope(f.db, x.identity, input)).toEqual({ deviceId: x.identity.deviceId });
  for (const identity of [
    { ...x.identity, userId: "bob" },
    { ...x.identity, organizationId: f.orgB },
    { ...x.identity, deviceId: crypto.randomUUID() },
  ])
    expect(await rejection(quotaScope(f.db, identity, input))).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(quotaScope(f.db, x.identity, { ...input, harness: "opencode" })),
  ).toBeInstanceOf(AccessDeniedError);
});

test("quota failure details persist with the failed turn and clear on owner retry", async () => {
  const x = await hostFixture(f);
  await x.alice.sendMessage(x.dm.id, "Review the release");
  const [claimed] = await x.claim();
  const host = await hostWork(f.db, x.agent.identity);
  await host.start(claimed!.turn.id, { attempt: 1, droppedItemIds: [] });
  const quotaFailure = { poolId: "plan", meterId: "weekly", resetsAt: "2026-12-18T09:00:00Z" };
  await host.finish(claimed!.turn.id, {
    attempt: 1,
    status: "needs_attention",
    outcome: null,
    error: "Weekly limit reached",
    quotaFailure,
    attentionReason: "failed",
    interruption: null,
    consumedItemIds: [],
    stillQueuedItemIds: [],
    usage: null,
  });
  expect(await x.turnRow(claimed!.turn.id)).toMatchObject({
    status: "needs_attention",
    quotaFailure,
  });
  const owner = await ownerAgentWork(f.db, x.owner);
  expect(
    (await owner.conversationWork(x.dm.id)).turns.find((turn) => turn.id === claimed!.turn.id)
      ?.quotaFailure,
  ).toEqual(quotaFailure);
  await owner.retryTurn(claimed!.turn.id);
  expect((await x.turnRow(claimed!.turn.id)).quotaFailure).toBeNull();
});
