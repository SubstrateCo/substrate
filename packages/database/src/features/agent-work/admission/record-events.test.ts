import { defaultExecutionLimits } from "@substrate/contracts/agents";

import { AccessDeniedError } from "../../../errors";
import { agentSubscriptions, agentTurns, agentWorkItems } from "../../../schema";
import { agentWorkFixture, ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { hostFixture } from "../../../testing/agent-work/host";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { executeAgentTool } from "../../../testing/agent-work/tool-execution";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { claimTurns } from "../host/claims/claim";
import { finishTurn } from "../host/lifecycle/finish";
import { startTurn } from "../host/lifecycle/lifecycle";
import { admit } from "./admission";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("same-owner agent assignments wake the assignee within the existing collaboration budget", async () => {
  const x = await mcpFixture(f);
  const peer = await ownedAgent(f, "alice", "Builder");
  const project = await f.forActor(f.alice).projects.create({ name: "Delegated work" });
  const spec = dmTurn(x.dm.id);
  const parent = await x.turn(spec);
  const input = {
    requestId: crypto.randomUUID(),
    records: [
      {
        projectId: project.entityId,
        title: "Check delivery",
        assigneeActorId: peer.actorId,
      },
    ],
  };
  const task = (await x.call("create_tasks", input, spec)).records[0]!.detail;
  expect((await x.call("create_tasks", input, spec)).records[0]!.detail).toEqual(task);
  const assignments = () =>
    f.db.select().from(agentWorkItems).where(eq(agentWorkItems.source, "record_event"));
  expect(await assignments()).toMatchObject([
    {
      userAgentId: peer.agentId,
      collaborationRootTurnId: parent.turnId,
      sourceRef: { entityId: task.id },
      held: false,
    },
  ]);
  const otherOwner = await ownedAgent(f, "bob", "Other owner's worker");
  expect(
    await rejection(
      x.call(
        "create_tasks",
        {
          ...input,
          requestId: crypto.randomUUID(),
          records: [{ ...input.records[0], assigneeActorId: otherOwner.actorId }],
        },
        spec,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  await f.db
    .update(agentTurns)
    .set({ collaborationSteps: 10 })
    .where(eq(agentTurns.id, parent.turnId));
  await x.call(
    "create_tasks",
    {
      ...input,
      requestId: crypto.randomUUID(),
      records: [{ ...input.records[0], title: "Another check" }],
    },
    spec,
  );
  const rows = await assignments();
  expect(rows).toHaveLength(2);
  expect(
    rows.filter(
      (row) => row.sourceRef.source === "record_event" && row.sourceRef.entityId !== task.id,
    ),
  ).toMatchObject([{ collaborationRootTurnId: parent.turnId }]);
  expect(
    await f.db.transaction((tx) =>
      claimTurns(
        tx,
        { ...peer.identity, deviceId: peer.device.id },
        {},
        new Date(Date.now() + 5000),
      ),
    ),
  ).toEqual([]);
});

for (const report of [false, true])
  test(`an open assignment needs a delivered private result (report=${report})`, async () => {
    const x = await hostFixture(f);
    const alice = f.forActor(f.alice);
    const project = await alice.projects.create({ name: "Launch" });
    const task = await alice.tasks.create({
      title: "Check delivery",
      projectEntityId: project.entityId,
      assigneeActorEntityId: x.agent.actorId,
    });
    const [assignment] = await x.claim();
    const id = assignment!.turn.id;
    await x.run((tx) => startTurn(tx, x.identity, id, { attempt: 1, droppedItemIds: [] }));
    if (report)
      await executeAgentTool(
        f.db,
        { ...x.agentIdentity, installationId: x.agent.identity.installationId },
        "reply",
        { requestId: crypto.randomUUID(), body: "Check delivery is assigned to me." },
        { turnId: id, attempt: 1 },
      );
    const turn = await x.turnRow(id);
    const ended = await x.run((tx) =>
      finishTurn(tx, turn, { status: "completed" }, x.identity.deviceId, new Date()),
    );
    expect(ended?.status).toBe(report ? "completed" : "needs_attention");
    expect((await alice.tasks.list(project.entityId))[0]).toMatchObject({
      entityId: task.entityId,
      status: "not_started",
      assigneeActorEntityId: x.agent.actorId,
    });
  });

test("a first assignment creates its private result destination and keeps comments in that task", async () => {
  const agent = await ownedAgent(f);
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Delivery" });
  const task = await alice.tasks.create({
    title: "Plan",
    projectEntityId: project.entityId,
    assigneeActorEntityId: agent.actorId,
  });
  const discussion = await alice.tasks.ensureDiscussion(task.entityId);
  const comment = await f.messaging("alice").sendMessage(discussion, "The deadline moved.");
  const rows = await f.db.select().from(agentWorkItems);
  const assignment = rows.find((row) => row.source === "record_event");
  expect(assignment).toBeDefined();
  expect(rows.filter((row) => row.source === "subscription_event")).toEqual([
    expect.objectContaining({
      sessionId: assignment!.sessionId,
      sourceRef: expect.objectContaining({ messageIds: [comment.id] }),
    }),
  ]);
  await alice.tasks.update(task.entityId, { assigneeActorEntityId: null });
  await alice.tasks.update(task.entityId, { assigneeActorEntityId: agent.actorId });
  const pending = await f.db
    .select()
    .from(agentWorkItems)
    .where(eq(agentWorkItems.status, "pending"));
  expect(pending.map((row) => row.source)).toEqual(["record_event"]);
  expect(pending[0]!.id).not.toBe(assignment!.id);
});

test("a peer update cannot lend its allowance to an exhausted assignment", async () => {
  const x = await hostFixture(f);
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Delivery" });
  const task = await alice.tasks.create({
    title: "Plan",
    projectEntityId: project.entityId,
    assigneeActorEntityId: x.agent.actorId,
  });
  const [assignment] = await x.claim();
  const id = assignment!.turn.id;
  await x.run((tx) => startTurn(tx, x.identity, id, { attempt: 1, droppedItemIds: [] }));
  await f.db
    .update(agentTurns)
    .set({ goalStarts: defaultExecutionLimits.starts })
    .where(eq(agentTurns.id, id));
  const peer = await agentWorkFixture(f, "Peer");
  const parent = await peer.turn(dmTurn(peer.dm.id));
  const [watch] = await f.db
    .select()
    .from(agentSubscriptions)
    .where(eq(agentSubscriptions.userAgentId, x.agent.agentId));
  const { items } = await x.run((tx) =>
    admit(tx, [
      {
        type: "subscription",
        originTurnId: parent.turnId,
        responsibleTaskId: task.entityId,
        subscription: { ...watch!, destination: { conversationId: x.dm.id, threadId: null } },
        activityIds: [crypto.randomUUID()],
        messageIds: [],
        agentHops: 1,
      },
    ]),
  );
  expect(items.map((item) => item.goalTurnId)).toEqual([id]);
});

test("both blockers must clear before claim; reassignment before start revokes the task", async () => {
  const x = await hostFixture(f);
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Release" });
  const create = (title: string) =>
    alice.tasks.create({ projectEntityId: project.entityId, title });
  const first = await create("Draft");
  const second = await create("Check");
  const release = await create("Ship");
  for (const blocker of [first, second])
    await alice.tasks.addLink(release.entityId, "blocked_by", blocker.entityId);
  await alice.tasks.update(release.entityId, { assigneeActorEntityId: x.agent.actorId });
  await alice.tasks.update(first.entityId, { status: "completed" });
  expect(await x.claim()).toEqual([]);
  const owner = await ownerAgentWork(f.db, x.owner);
  const activity = await owner.agentActivity(x.agent.agentId);
  expect(activity.queue[0]?.waitReason).toBe("task_held");
  await alice.tasks.update(second.entityId, { status: "completed" });
  const claimed = await x.claim();
  expect(claimed.map((row) => row.session.key)).toEqual([`task:${release.entityId}`]);
  await alice.tasks.update(release.entityId, { assigneeActorEntityId: f.alice });
  const result = await x.run((tx) =>
    startTurn(tx, x.identity, claimed[0]!.turn.id, { attempt: 1, droppedItemIds: [] }),
  );
  expect(result.status).not.toBe("running");
  expect((await x.claim()).filter((row) => row.session.kind === "task")).toEqual([]);
});

test("losing project access after claim prevents starting or reclaiming an assigned task", async () => {
  const x = await hostFixture(f);
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Handoff" });
  await alice.projects.share(project.entityId, f.bob, "owner");
  const task = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Review",
    assigneeActorEntityId: x.agent.actorId,
  });
  const [claimed] = await x.claim();
  expect(claimed?.session.key).toBe(`task:${task.entityId}`);
  const bob = f.forActor(f.bob);
  await bob.permissions.revoke({ entityId: project.entityId, actorEntityId: f.alice });
  expect((await bob.tasks.get(task.entityId)).assigneeActorEntityId).toBe(x.agent.actorId);
  const result = await x.run((tx) =>
    startTurn(tx, x.identity, claimed!.turn.id, { attempt: 1, droppedItemIds: [] }),
  );
  expect(result.status).not.toBe("running");
  expect((await x.claim()).filter((row) => row.session.kind === "task")).toEqual([]);
});

test("self-assignment records responsibility but cannot start a fresh work chain", async () => {
  const x = await agentWorkFixture(f);
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  const self = await f.forActor(x.agent.actorId).tasks.create({
    projectEntityId: project.entityId,
    title: "Ship",
    assigneeActorEntityId: x.agent.actorId,
  });
  expect(
    (await alice.projects.getDetail(project.entityId)).tasks.map((task) => task.entityId),
  ).toEqual([self.entityId]);
  expect(
    await f.db.select().from(agentWorkItems).where(eq(agentWorkItems.source, "record_event")),
  ).toEqual([]);
  const task = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Ship",
    assigneeActorEntityId: x.agent.actorId,
  });
  expect(await f.db.select().from(agentWorkItems)).toEqual([
    expect.objectContaining({
      userAgentId: x.agent.agentId,
      sourceRef: expect.objectContaining({ source: "record_event", entityId: task.entityId }),
    }),
  ]);
});
