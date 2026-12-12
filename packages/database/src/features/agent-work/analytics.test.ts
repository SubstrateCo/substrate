import { userAgents } from "../../core/actors/user-agents.schema";
import { commit } from "../../core/effects";
import { hostWork } from "../../testing/agent-work/agent-work";
import { hostFixture } from "../../testing/agent-work/host";
import { setupDatabase } from "../../testing/database/database";
import { finishTurn } from "./host/lifecycle/finish";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("admitted work links source messages; starts and final usage count once per attempt", async () => {
  const x = await hostFixture(f);
  await f.db
    .update(userAgents)
    .set({ harness: "codex", model: "test-model" })
    .where(eq(userAgents.id, x.agent.agentId));
  const chat = (await f.forSession("alice")).messaging;
  const sent = await chat.sendMessage(x.dm.id, "secret request");
  const admitted = sent.analytics?.find((event) => event.event === "agent_work_admitted");
  expect(admitted).toMatchObject({
    userId: "alice",
    organizationId: f.orgA,
    properties: {
      agent_id: x.agent.agentId,
      trigger_type: "owner_message",
      source_message_ids: [sent.result.id],
      initiated_by_user_id: "alice",
      can_start_turn: true,
    },
  });
  expect(JSON.stringify(admitted)).not.toContain("secret request");
  const [claimed] = await x.claim();
  const host = await hostWork(f.db, x.agent.identity);
  const started = await host.start(claimed!.turn.id, { attempt: 1, droppedItemIds: [] });
  expect(started.analytics).toMatchObject([
    {
      event: "agent_turn_started",
      properties: {
        turn_id: claimed!.turn.id,
        attempt: 1,
        trigger_types: ["owner_message"],
        device_id: x.identity.deviceId,
        automatic: false,
        queue_wait_ms: expect.any(Number),
        harness: "codex",
        model: "test-model",
      },
    },
  ]);
  expect(
    (await host.start(claimed!.turn.id, { attempt: 1, droppedItemIds: [] })).analytics,
  ).toBeUndefined();
  const progress = await host.progress(claimed!.turn.id, {
    attempt: 1,
    activity: "private activity",
    consumedItemIds: [],
    usage: { contextUsed: 100, contextWindow: 1000 },
  });
  expect(progress.analytics).toBeUndefined();
  const turn = await x.turnRow(claimed!.turn.id);
  const finished = await host.finish(turn.id, {
    attempt: 1,
    status: "failed",
    outcome: null,
    error: "private error",
    attentionReason: null,
    interruption: null,
    consumedItemIds: [],
    stillQueuedItemIds: [],
    usage: {
      totalTokens: 120,
      inputTokens: 100,
      outputTokens: 20,
      cachedInputTokens: 40,
      cachedWriteTokens: 10,
      reasoningTokens: 5,
    },
  });
  expect(finished.analytics?.map((event) => event.event)).toEqual([
    "agent_turn_finished",
    "agent_usage_recorded",
  ]);
  expect(finished.analytics).toMatchObject([
    { event: "agent_turn_finished", properties: { harness: "codex", model: "test-model" } },
    { event: "agent_usage_recorded", properties: { harness: "codex", model: "test-model" } },
  ]);
  expect(finished.analytics?.find((event) => event.event === "agent_usage_recorded")).toMatchObject(
    {
      userId: "alice",
      organizationId: f.orgA,
      properties: {
        input_tokens: 100,
        output_tokens: 20,
        cached_input_tokens: 40,
        total_tokens: 120,
        cached_write_tokens: 10,
        reasoning_tokens: 5,
        usage_complete: true,
        usage_source: "harness",
        attempt: 1,
      },
    },
  );
  expect(JSON.stringify(finished.analytics)).not.toContain("private");
  expect((await x.turnRow(turn.id)).usage).toEqual({
    totalTokens: 120,
    inputTokens: 100,
    outputTokens: 20,
    cachedInputTokens: 40,
    cachedWriteTokens: 10,
    reasoningTokens: 5,
  });
  const replayed = await commit(f.db, (tx) =>
    finishTurn(
      tx,
      turn,
      { status: "failed", usage: { inputTokens: 100, outputTokens: 20 } },
      null,
      new Date(),
    ),
  );
  expect(replayed.analytics).toBeUndefined();
});

test("recovery ends the prior attempt with unknown usage; context size is not token consumption", async () => {
  const x = await hostFixture(f);
  await f.db
    .update(userAgents)
    .set({ harness: "claude", model: null })
    .where(eq(userAgents.id, x.agent.agentId));
  await x.alice.sendMessage(x.dm.id, "work");
  const [claimed] = await x.claim();
  const host = await hostWork(f.db, x.agent.identity);
  await host.start(claimed!.turn.id, { attempt: 1, droppedItemIds: [] });
  const recovered = await host.recover(claimed!.turn.id, { attempt: 1, unfinishedTool: false });
  expect(recovered.analytics).toMatchObject([
    {
      event: "agent_turn_finished",
      properties: { attempt: 1, status: "interrupted", harness: "claude", model: null },
    },
    {
      event: "agent_usage_recorded",
      properties: {
        input_tokens: null,
        output_tokens: null,
        usage_complete: false,
        harness: "claude",
        model: null,
      },
    },
  ]);
  const restarted = await host.start(claimed!.turn.id, { attempt: 2, droppedItemIds: [] });
  expect(restarted.analytics).toMatchObject([
    { event: "agent_turn_started", properties: { attempt: 2, harness: "claude", model: null } },
  ]);
  const finished = await host.finish(claimed!.turn.id, {
    attempt: 2,
    status: "completed",
    outcome: null,
    error: null,
    attentionReason: null,
    interruption: null,
    consumedItemIds: [],
    stillQueuedItemIds: [],
    usage: { contextUsed: 500, contextWindow: 1000 },
  });
  expect(finished.analytics).toMatchObject([
    { event: "agent_turn_finished", properties: { attempt: 2, duration_ms: null } },
    {
      event: "agent_usage_recorded",
      properties: {
        input_tokens: null,
        output_tokens: null,
        cached_input_tokens: null,
        total_tokens: null,
        cached_write_tokens: null,
        reasoning_tokens: null,
        usage_complete: false,
      },
    },
  ]);
});
