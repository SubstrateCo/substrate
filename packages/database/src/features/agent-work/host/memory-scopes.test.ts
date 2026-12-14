import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { hostFixture } from "../../../testing/agent-work/host";
import { setupDatabase } from "../../../testing/database/database";
import { removedMemoryScopes } from "./memory-scopes";
import { createHostRepository } from "./repository";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("idle host sync confirms deleted routine and subscription scopes, but keeps paused records", async () => {
  const x = await hostFixture(f);
  const owner = await ownerAgentWork(f.db, x.owner);
  const { result: routine } = await owner.createRoutine(x.agent.agentId, {
    name: "Digest",
    prompt: "Summarize the day.",
    cron: "0 9 * * *",
    timezone: "UTC",
    enabled: false,
    destination: null,
  });
  const channel = await f
    .messaging("alice")
    .createConversation({ kind: "channel", name: "Updates" });
  const { result: subscription } = await owner.createSubscription({
    userAgentId: x.agent.agentId,
    scope: "conversation",
    conversationId: channel.id,
    instructions: "Watch updates.",
  });
  await owner.updateSubscription(subscription.id, { paused: true });
  const memoryScopes = [
    { userAgentId: x.agent.agentId, kind: "routine" as const, id: routine.id },
    { userAgentId: x.agent.agentId, kind: "subscription" as const, id: subscription.id },
  ];
  const host = createHostRepository(f.db, x.identity);
  const input = { busySessionIds: [], turns: [], memoryScopes };
  expect((await host.reconcile(input)).result.removedMemoryScopes).toEqual([]);
  await owner.deleteRoutine(routine.id);
  await owner.deleteSubscription(subscription.id);
  expect((await host.reconcile(input)).result.removedMemoryScopes).toEqual(memoryScopes);
});

test("scope cleanup cannot confirm records for another owner, workspace or home desktop", async () => {
  const x = await hostFixture(f);
  const scopes = [
    { userAgentId: x.agent.agentId, kind: "routine" as const, id: crypto.randomUUID() },
  ];
  expect(await removedMemoryScopes(f.db, x.identity, scopes)).toEqual(scopes);
  for (const identity of [
    { ...x.identity, userId: "bob" },
    { ...x.identity, organizationId: f.orgB },
    { ...x.identity, deviceId: crypto.randomUUID() },
  ])
    expect(await removedMemoryScopes(f.db, identity, scopes)).toEqual([]);
});
