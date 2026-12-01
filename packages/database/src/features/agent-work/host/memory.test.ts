import { sessionKeys } from "@substrate/contracts/agent-work";

import { ensureUserAgentActor } from "../../../core/actors/provisioning";
import { registerDevice } from "../../../core/devices/repository";
import { ValidationError } from "../../../errors";
import { member } from "../../../schema";
import { hostWork, ownerAgentWork } from "../../../testing/agent-work";
import { setupDatabase } from "../../../testing/database";
import { hostFixture } from "../../../testing/host";
import { rejection } from "../../../testing/rejection";
import { createAgentRepository } from "../../agents/repository";
import { executeAgentTool } from "../../mcp/execution";
import { expect, test } from "bun:test";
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

test("memory reviews rank after helper work", async () => {
  const x = await hostFixture(f);
  const host = await hostWork(f.db, x.agent.identity);
  await host.submitReflect({ userAgentId: x.agent.agentId, through: "1" });
  const parent = await x.session({ key: sessionKeys.dm(x.dm.id), kind: "dm" });
  const helperId = crypto.randomUUID();
  const helper = await x.session({
    key: sessionKeys.helper(helperId),
    kind: "helper",
    parentSessionId: parent.id,
  });
  await x.item(helper, { source: "helper_task", helperId });
  expect((await x.claim()).map((turn) => turn.session.kind)).toEqual(["helper", "memory"]);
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

test("only three consecutive failed memory reviews need the owner, and a failed cursor can retry", async () => {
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
  ).toBe(true);
  const [retry] = await x.claim();
  expect(retry!.session.kind).toBe("memory");
  await host.start(retry!.turn.id, { attempt: 1, droppedItemIds: [] });
  await host.finish(retry!.turn.id, finished);
  expect((await owner.listStatus())[0]!.state).toBe("idle");
  expect((await owner.agentActivity(x.agent.agentId)).currentTurns).toEqual([]);
});

for (const command of ["disable", "delete"] as const) {
  test(`${command} also stops a live memory review`, async () => {
    const x = await hostFixture(f);
    const host = await hostWork(f.db, x.agent.identity);
    await host.submitReflect({ userAgentId: x.agent.agentId, through: "1" });
    const [claimed] = await x.claim();
    await host.start(claimed!.turn.id, { attempt: 1, droppedItemIds: [] });
    const agents = createAgentRepository(f.db, "alice");
    const definition = (await agents.list()).agents.find((agent) => agent.id === x.agent.agentId)!;
    if (command === "disable") await agents.saveAgent({ ...definition, enabled: false });
    else await agents.deleteAgent(definition.id);
    expect(await x.turnRow(claimed!.turn.id)).toMatchObject({
      status: "stopping",
      interruption: "stop",
    });
    expect(await x.claim()).toEqual([]);
  });
}

test("the same agent's memory sessions stay in the workspace that admitted them", async () => {
  const x = await hostFixture(f);
  await f.db
    .insert(member)
    .values({ id: "alice-b", userId: "alice", organizationId: f.orgB, role: "member" });
  await ensureUserAgentActor(f.db, {
    userId: "alice",
    organizationId: f.orgB,
    userAgentId: x.agent.agentId,
  });
  const home = await hostWork(f.db, x.agent.identity);
  await home.submitReflect({ userAgentId: x.agent.agentId, through: "1" });
  const [first] = await x.claim();
  await home.start(first!.turn.id, { attempt: 1, droppedItemIds: [] });
  await home.finish(first!.turn.id, finished);
  const identity = { ...x.identity, organizationId: f.orgB };
  const other = await hostWork(f.db, { ...x.agent.identity, organizationId: f.orgB });
  expect(
    (await other.submitReflect({ userAgentId: x.agent.agentId, through: "1" })).result.created,
  ).toBe(true);
  expect(await x.claim()).toEqual([]);
  const [second] = await x.claim({}, new Date(), identity);
  expect(second!.session.id).not.toBe(first!.session.id);
  expect(second!.session.key).toBe(first!.session.key);
  expect((await x.turnRow(second!.turn.id)).organizationId).toBe(f.orgB);
  await other.start(second!.turn.id, { attempt: 1, droppedItemIds: [] });
  await other.finish(second!.turn.id, { ...finished, status: "failed" });
  expect(
    (await other.submitReflect({ userAgentId: x.agent.agentId, through: "1" })).result.created,
  ).toBe(true);
  const retry = (await x.items()).at(-1)!;
  expect(retry.dedupeKey).toBe(
    `reflect:${createHash("sha256").update(f.orgB).digest("hex")}:1:retry:1`,
  );
  expect(
    (await home.submitReflect({ userAgentId: x.agent.agentId, through: "1" })).result.created,
  ).toBe(false);
});

test("one agent can have a pending review of the same cursor in each workspace", async () => {
  const x = await hostFixture(f);
  await f.db
    .insert(member)
    .values({ id: "alice-b", userId: "alice", organizationId: f.orgB, role: "member" });
  await ensureUserAgentActor(f.db, {
    userId: "alice",
    organizationId: f.orgB,
    userAgentId: x.agent.agentId,
  });
  const home = await hostWork(f.db, x.agent.identity);
  const other = await hostWork(f.db, { ...x.agent.identity, organizationId: f.orgB });
  const input = { userAgentId: x.agent.agentId, through: "1" };
  const submitted = await Promise.all([home.submitReflect(input), other.submitReflect(input)]);
  expect(submitted.map(({ result }) => result.created)).toEqual([true, true]);
  expect((await home.submitReflect(input)).result.created).toBe(false);
  expect((await other.submitReflect(input)).result.created).toBe(false);
  const pending = await x.items();
  expect(pending.map((item) => item.organizationId).sort()).toEqual([f.orgA, f.orgB]);
  expect(new Set(pending.map((item) => item.dedupeKey)).size).toBe(2);
});
