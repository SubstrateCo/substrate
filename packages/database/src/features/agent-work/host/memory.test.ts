import { sessionKeys } from "@substrate/contracts/agent-work";

import { registerDevice } from "../../../core/devices/repository";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { desktopDevices, member } from "../../../schema";
import { hostWork, ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { hostFixture } from "../../../testing/agent-work/host";
import { executeAgentTool } from "../../../testing/agent-work/tool-execution";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { createAgentRepository } from "../../agents/repository";
import { agentWorkAlerts } from "../../attention/agent-alerts";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createHash } from "node:crypto";

const f = setupDatabase();
const finished = {
  attempt: 1,
  status: "completed" as const,
  outcome: "silent" as const,
  error: null,
  attentionReason: null,
  interruption: null,
  consumedItemIds: [],
  stillQueuedItemIds: [],
  usage: null,
};

test("reflect admission requires the home device and allows only one pending or live item per agent", async () => {
  const x = await hostFixture(f);
  const host = await hostWork(f.db, x.agent.identity);
  const input = { userAgentId: x.agent.agentId, through: "42" };
  const installationId = crypto.randomUUID();
  await registerDevice(f.db, "alice", { installationId, name: "Other", platform: "linux" });
  const other = await hostWork(f.db, { ...x.agent.identity, installationId });
  expect((await other.submitReflect(input)).result).toEqual({ created: false });
  const submitted = await Promise.all([
    host.submitReflect(input),
    host.submitReflect({ ...input, through: "43" }),
  ]);
  expect(submitted.filter((item) => item.result.created)).toHaveLength(1);
  expect((await host.submitReflect({ ...input, through: "44" })).result.created).toBe(false);
  const [claimed] = await x.claim();
  expect(claimed!.session).toMatchObject({
    kind: "memory",
    key: sessionKeys.memory(x.agent.agentId),
  });
  expect(claimed!.turn).toMatchObject({
    folderKey: `memory:${x.agent.agentId}`,
    kind: "unattended",
  });
  expect((await host.submitReflect({ ...input, through: "45" })).result.created).toBe(false);
  await host.start(claimed!.turn.id, { attempt: 1, droppedItemIds: [] });
  await host.progress(claimed!.turn.id, {
    attempt: 1,
    consumedItemIds: claimed!.items.map((item) => item.id),
  });
  expect((await host.submitReflect({ ...input, through: "46" })).result.created).toBe(false);
});

for (const memoryFirst of [true, false]) {
  test(`a live ${memoryFirst ? "memory" : "main"} folder does not block the other folder`, async () => {
    const x = await hostFixture(f);
    const host = await hostWork(f.db, x.agent.identity);
    const reflect = () => host.submitReflect({ userAgentId: x.agent.agentId, through: "1" });
    const message = () => x.alice.sendMessage(x.dm.id, "Work in the main folder");
    await (memoryFirst ? reflect() : message());
    const [first] = await x.claim();
    await host.start(first!.turn.id, { attempt: 1, droppedItemIds: [] });
    await (memoryFirst ? message() : reflect());
    const [second] = await x.claim();
    expect([first!.turn.folderKey, second!.turn.folderKey]).toEqual(
      memoryFirst
        ? [`memory:${x.agent.agentId}`, `main:${x.agent.agentId}`]
        : [`main:${x.agent.agentId}`, `memory:${x.agent.agentId}`],
    );
  });
}

test("memory reviews rank after owner work", async () => {
  const x = await hostFixture(f);
  const host = await hostWork(f.db, x.agent.identity);
  await host.submitReflect({ userAgentId: x.agent.agentId, through: "1" });
  await x.alice.sendMessage(x.dm.id, "Do my work");
  expect((await x.claim()).map((turn) => turn.session.kind)).toEqual(["dm", "memory"]);
});

for (const status of ["failed", "cancelled"] as const) {
  test(`a ${status} review blocks neither a later review nor main work`, async () => {
    const x = await hostFixture(f);
    const host = await hostWork(f.db, x.agent.identity);
    const input = { userAgentId: x.agent.agentId, through: "1" };
    await host.submitReflect(input);
    const [first] = await x.claim();
    await host.start(first!.turn.id, { attempt: 1, droppedItemIds: [] });
    await host.finish(first!.turn.id, { ...finished, status });
    expect((await host.submitReflect(input)).result.created).toBe(true);
    await x.alice.sendMessage(x.dm.id, "Do my work");
    expect((await x.claim()).map((turn) => turn.session.kind)).toEqual(["dm", "memory"]);
  });
}

test("memory reviews cannot call read or write server tools and remain quiet in owner status", async () => {
  const x = await hostFixture(f);
  const host = await hostWork(f.db, x.agent.identity);
  await host.submitReflect({ userAgentId: x.agent.agentId, through: "1" });
  const owner = await ownerAgentWork(f.db, x.owner);
  expect((await owner.listStatus())[0]).toMatchObject({ state: "idle", queuedCount: 0 });
  const [claimed] = await x.claim();
  await host.start(claimed!.turn.id, { attempt: 1, droppedItemIds: [] });
  const caller = { ...x.agentIdentity, installationId: x.agent.identity.installationId };
  const context = { turnId: claimed!.turn.id, attempt: 1 };
  for (const tool of ["get_me", "list_my_work", "reply"] as const) {
    const error = await rejection(
      executeAgentTool(
        f.db,
        caller,
        tool,
        tool === "reply" ? { requestId: crypto.randomUUID(), body: "Forbidden" } : {},
        context,
      ),
    );
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.message).toContain("Memory reviews cannot call server tools");
  }
  expect((await owner.listStatus())[0]!.state).toBe("idle");
  await host.finish(claimed!.turn.id, finished);
  const activity = await owner.agentActivity(x.agent.agentId);
  expect(activity.turns[0]).toMatchObject({ sessionKind: "memory", status: "completed" });
  expect(activity.subjects[claimed!.turn.id]).toBe("Reviewed its memory");
  expect(
    (await host.submitReflect({ userAgentId: x.agent.agentId, through: "1" })).result.created,
  ).toBe(false);
});

test("after three consecutive failures only an owner retry runs the paused review", async () => {
  const x = await hostFixture(f);
  const host = await hostWork(f.db, x.agent.identity);
  const owner = await ownerAgentWork(f.db, x.owner);
  const key = `reflect:${createHash("sha256").update(f.orgA).digest("hex")}:1`;
  for (let index = 0; index < 3; index++) {
    expect(
      (await host.submitReflect({ userAgentId: x.agent.agentId, through: "1" })).result.created,
    ).toBe(true);
    expect(
      (await host.submitReflect({ userAgentId: x.agent.agentId, through: "1" })).result.created,
    ).toBe(false);
    const latestItem = (await x.items()).at(-1)!;
    expect(latestItem.dedupeKey).toBe(index === 0 ? key : `${key}:retry:${index}`);
    const [claimed] = await x.claim();
    expect(claimed!.items[0]!.sourceRef).toEqual({ source: "reflect", through: "1" });
    await host.start(claimed!.turn.id, { attempt: 1, droppedItemIds: [] });
    await host.finish(claimed!.turn.id, {
      ...finished,
      status: "failed",
      error: "Model failed",
      attentionReason: "failed",
    });
    expect((await x.turnRow(claimed!.turn.id)).status).toBe(
      index === 2 ? "needs_attention" : "failed",
    );
    expect((await owner.listStatus())[0]!.state).toBe(index === 2 ? "needs_you" : "idle");
  }
  expect(
    (await host.submitReflect({ userAgentId: x.agent.agentId, through: "1" })).result.created,
  ).toBe(false);
  const retry = (await owner.listNeedsYou()).turns[0]!;
  await owner.retryTurn(retry.id);
  await host.start(retry.id, { attempt: 2, droppedItemIds: [] });
  await host.finish(retry.id, { ...finished, attempt: 2 });
  expect((await owner.listStatus())[0]!.state).toBe("idle");
  expect((await owner.agentActivity(x.agent.agentId)).currentTurns).toEqual([]);
});

test("capacity pauses immediately across cursors and resumes only the matching attempt", async () => {
  const x = await hostFixture(f);
  const host = await hostWork(f.db, x.agent.identity);
  const owner = await ownerAgentWork(f.db, x.owner);
  const input = { userAgentId: x.agent.agentId, through: "1" };
  await host.submitReflect(input);
  const [review] = await x.claim();
  const turnId = review!.turn.id;
  await host.start(turnId, { attempt: 1, droppedItemIds: [] });
  await host.progress(turnId, {
    attempt: 1,
    consumedItemIds: review!.items.map((item) => item.id),
  });
  const error = "Memory is full. This update needs 2 more note slots.";
  await host.finish(turnId, {
    ...finished,
    status: "failed",
    attentionReason: "memory_capacity",
    error,
  });
  expect((await owner.listNeedsYou()).turns).toMatchObject([
    { id: turnId, memoryReview: true, attentionReason: "memory_capacity", error },
  ]);
  expect((await host.submitReflect({ ...input, through: "2" })).result.created).toBe(false);
  expect(
    (await agentWorkAlerts(f.db, x.owner.userId)).find((alert) => alert.key === `turn:${turnId}`)
      ?.body,
  ).toContain("2 more note slots");
  expect(
    (await host.submitReflect({ ...input, capacityRestored: { turnId, attempt: 2 } })).result
      .created,
  ).toBe(false);
  expect(
    (await host.submitReflect({ ...input, capacityRestored: { turnId, attempt: 1 } })).result
      .created,
  ).toBe(true);
  expect((await x.turnRow(turnId)).attempt).toBe(2);
  await host.start(turnId, { attempt: 2, droppedItemIds: [] });
  await host.finish(turnId, { ...finished, attempt: 2 });
  expect((await owner.listNeedsYou()).turns).toEqual([]);
  expect(
    (await host.submitReflect({ ...input, through: "2", capacityRestored: { turnId, attempt: 1 } }))
      .result.created,
  ).toBe(false);
  expect((await host.submitReflect(input)).result.created).toBe(false);
  expect((await host.submitReflect({ ...input, through: "2" })).result.created).toBe(true);
});

test("a background pause before automatic recovery starts preserves the original review cursor", async () => {
  const x = await hostFixture(f);
  const host = await hostWork(f.db, x.agent.identity);
  const userAgentId = x.agent.agentId;
  await host.submitReflect({ userAgentId, through: "42" });
  const [review] = await x.claim();
  const turnId = review!.turn.id;
  await host.start(turnId, { attempt: 1, droppedItemIds: [] });
  await host.finish(turnId, { ...finished, status: "failed", attentionReason: "memory_capacity" });
  await host.submitReflect({
    userAgentId,
    through: "99",
    capacityRestored: { turnId, attempt: 1 },
  });
  const pause = (backgroundPaused: boolean) =>
    f.db
      .update(desktopDevices)
      .set({ backgroundPaused })
      .where(eq(desktopDevices.id, x.identity.deviceId));
  await pause(true);
  await host.start(turnId, { attempt: 2, droppedItemIds: [] });
  expect((await x.turnRow(turnId)).status).toBe("cancelled");
  expect(await x.claim()).toEqual([]);
  await pause(false);
  const [resumed] = await x.claim();
  expect(resumed!.items).toMatchObject([
    { id: review!.items[0]!.id, sourceRef: { source: "reflect", through: "42" } },
  ]);
});

for (const command of ["disable", "delete"] as const) {
  test(`${command} also stops a live memory review`, async () => {
    const x = await hostFixture(f);
    const host = await hostWork(f.db, x.agent.identity);
    await host.submitReflect({ userAgentId: x.agent.agentId, through: "1" });
    const [claimed] = await x.claim();
    await host.start(claimed!.turn.id, { attempt: 1, droppedItemIds: [] });
    const agents = createAgentRepository(f.db, "alice", undefined, f.orgA);
    const [definition] = (await agents.list()).agents.flatMap((agent) =>
      agent.kind === "harness" && agent.id === x.agent.agentId ? [agent] : [],
    );
    if (!definition) throw new Error("The agent is not listed.");
    if (command === "disable") await agents.updateAgent({ id: definition.id, enabled: false });
    else await agents.deleteAgent(definition.id);
    expect(await x.turnRow(claimed!.turn.id)).toMatchObject({
      status: "stopping",
      interruption: "stop",
    });
    expect(await x.claim()).toEqual([]);
  });
}

test("a memory review is admitted only in the agent's own workspace", async () => {
  const x = await hostFixture(f);
  await f.db
    .insert(member)
    .values({ id: "alice-b", userId: "alice", organizationId: f.orgB, role: "member" });
  const input = { userAgentId: x.agent.agentId, through: "1" };
  const other = await hostWork(f.db, { ...x.agent.identity, organizationId: f.orgB });
  expect(await rejection(other.submitReflect(input))).toBeInstanceOf(AccessDeniedError);
  expect(await x.items()).toEqual([]);
  const home = await hostWork(f.db, x.agent.identity);
  expect((await home.submitReflect(input)).result.created).toBe(true);
  expect((await x.items()).map((item) => item.organizationId)).toEqual([f.orgA]);
});
