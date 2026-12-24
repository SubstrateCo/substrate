import { sessionKeys } from "@substrate/contracts/agent-work";

import { userAgents } from "../../core/actors/user-agents.schema";
import { commit } from "../../core/effects";
import { hostWork } from "../../testing/agent-work/agent-work";
import { hostFixture } from "../../testing/agent-work/host";
import { executeAgentTool } from "../../testing/agent-work/tool-execution";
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
        background_concurrency: 0,
        queue_wait_ms: expect.any(Number),
        harness: "codex",
        model: null,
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
    {
      event: "agent_turn_finished",
      properties: {
        harness: "codex",
        model: null,
        turn_messages: 0,
        turn_records: 0,
        turn_owner_requests: 0,
        needs_owner_attention: false,
      },
    },
    { event: "agent_usage_recorded", properties: { harness: "codex", model: null } },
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
        usage_source: "codex",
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

for (const model of ["acp-model", "default"]) {
  test(`turn analytics do not substitute the saved selection for ${model}`, async () => {
    const x = await hostFixture(f);
    await f.db
      .update(userAgents)
      .set({ model: "saved-model" })
      .where(eq(userAgents.id, x.agent.agentId));
    await x.alice.sendMessage(x.dm.id, "work");
    const [claimed] = await x.claim();
    const id = claimed!.turn.id;
    const host = await hostWork(f.db, x.agent.identity);
    await host.start(id, { attempt: 1, droppedItemIds: [] });
    await host.progress(id, {
      attempt: 1,
      consumedItemIds: [],
      usage: { model, contextUsed: 100, contextWindow: 1000 },
    });
    const turn = await x.turnRow(id);
    const ended = await commit(f.db, (tx) =>
      finishTurn(tx, turn, { status: "completed" }, x.identity.deviceId, new Date()),
    );
    expect(ended.analytics).toMatchObject([
      { event: "agent_turn_finished", properties: { model: model === "default" ? null : model } },
      { event: "agent_usage_recorded", properties: { model: model === "default" ? null : model } },
    ]);
  });
}

for (const models of [["resolved-model"], ["main-model", "helper-model"]]) {
  test(`finished analytics retain ${models.length} model usage rows over progress selection`, async () => {
    const x = await hostFixture(f);
    await x.alice.sendMessage(x.dm.id, "work");
    const [claimed] = await x.claim();
    const id = claimed!.turn.id;
    const host = await hostWork(f.db, x.agent.identity);
    await host.start(id, { attempt: 1, droppedItemIds: [] });
    await host.progress(id, {
      attempt: 1,
      consumedItemIds: [],
      usage: { model: "selected-model", contextUsed: 100, contextWindow: 1000 },
    });
    const modelUsage = models.map((model) => ({ model, inputTokens: 10, outputTokens: 2 }));
    const ended = await host.finish(id, {
      attempt: 1,
      status: "completed",
      outcome: null,
      error: null,
      attentionReason: null,
      interruption: null,
      consumedItemIds: [],
      stillQueuedItemIds: [],
      usage: { inputTokens: 10, outputTokens: 2, modelUsage },
    });
    const model = models.length === 1 ? models[0] : null;
    expect(ended.analytics).toMatchObject([
      { event: "agent_turn_finished", properties: { model } },
      {
        event: "agent_usage_recorded",
        properties: { model, model_usage: modelUsage, input_tokens: 10 },
      },
    ]);
    expect((await x.turnRow(id)).usage?.modelUsage).toEqual(modelUsage);
  });
}

test("device concurrency counts quiet background starts, excluding claims and finished turns", async () => {
  const x = await hostFixture(f);
  for (const agent of [x.agent, await x.sibling("B")]) {
    const routineId = crypto.randomUUID();
    const session = await x.session(
      { key: sessionKeys.routine(routineId), kind: "routine" },
      agent,
    );
    await x.item(session, {
      source: "routine",
      routineId,
      revision: 1,
      scheduledAt: new Date().toISOString(),
    });
  }
  const host = await hostWork(f.db, x.agent.identity);
  const turns = await x.claim();
  expect(turns).toHaveLength(2);
  for (const [index, { turn }] of turns.entries()) {
    const started = await host.start(turn.id, { attempt: 1, droppedItemIds: [] });
    expect(
      started.analytics?.find((e) => e.event === "agent_turn_started")?.properties,
    ).toMatchObject({
      automatic: true,
      background_concurrency: index + 1,
      device_id: x.identity.deviceId,
    });
  }
  const turn = await x.turnRow(turns[0]!.turn.id);
  const ended = await commit(f.db, (tx) =>
    finishTurn(
      tx,
      turn,
      { status: "completed", outcome: "silent" },
      x.identity.deviceId,
      new Date(),
    ),
  );
  expect(ended.analytics?.find((e) => e.event === "agent_turn_finished")?.properties).toMatchObject(
    {
      background_concurrency: 1,
      outcome: "silent",
      turn_messages: 0,
    },
  );
});

test("server output and owner request counts survive a missing harness outcome", async () => {
  const x = await hostFixture(f);
  await x.alice.sendMessage(x.dm.id, "Help");
  const [claimed] = await x.claim();
  const id = claimed!.turn.id;
  const host = await hostWork(f.db, x.agent.identity);
  await host.start(id, { attempt: 1, droppedItemIds: [] });
  await executeAgentTool(
    f.db,
    { ...x.agentIdentity, installationId: x.agent.identity.installationId },
    "reply",
    { requestId: crypto.randomUUID(), body: "Private question", ask: { question: "Which?" } },
    { turnId: id, attempt: 1 },
  );
  const turn = await x.turnRow(id);
  const ended = await commit(f.db, (tx) =>
    finishTurn(tx, turn, { status: "completed" }, x.identity.deviceId, new Date()),
  );
  expect(ended.analytics?.find((e) => e.event === "agent_turn_finished")?.properties).toMatchObject(
    {
      outcome: null,
      turn_messages: 1,
      turn_owner_requests: 1,
    },
  );
  expect(
    ended.analytics?.find((e) => e.event === "agent_usage_recorded")?.properties,
  ).toMatchObject({
    goal_turn_id: id,
    goal_tool_calls: 1,
  });
  expect(JSON.stringify(ended.analytics)).not.toContain("Private question");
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
    {
      event: "agent_turn_started",
      properties: {
        attempt: 2,
        harness: "claude",
        model: null,
        automatic: true,
        background_concurrency: 1,
      },
    },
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
    usage: { model: "native-default", contextUsed: 500, contextWindow: 1000 },
  });
  expect(finished.analytics).toMatchObject([
    {
      event: "agent_turn_finished",
      properties: { attempt: 2, duration_ms: expect.any(Number), model: "native-default" },
    },
    {
      event: "agent_usage_recorded",
      properties: {
        model: "native-default",
        usage_source: "claude",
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
