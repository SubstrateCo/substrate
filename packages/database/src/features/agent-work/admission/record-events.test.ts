import { wakeDedupeKeys } from "@substrate/contracts/agent-work";

import { agentWorkItems, entityActivity } from "../../../schema";
import { agentWorkFixture } from "../../../testing/agent-work";
import { setupDatabase } from "../../../testing/database";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();

const recordItems = () =>
  f.db.select().from(agentWorkItems).where(eq(agentWorkItems.source, "record_event"));

test("only the owner's assignment of a record to their agent gives the agent work", async () => {
  const x = await agentWorkFixture(f);
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });

  // The agent's own assignment never wakes it.
  await f.forActor(x.agent.actorId).tasks.create({
    projectEntityId: project.entityId,
    title: "Agent's task",
    assigneeActorEntityId: x.agent.actorId,
  });
  expect(await recordItems()).toEqual([]);

  const task = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Ship",
    assigneeActorEntityId: x.agent.actorId,
  });
  // Another person's change to the task is not an assignment by the owner.
  await f.forActor(f.bob).tasks.update(task.entityId, { title: "Ship it" });
  const [created] = await f.db
    .select({ id: entityActivity.id })
    .from(entityActivity)
    .where(and(eq(entityActivity.entityId, task.entityId), eq(entityActivity.action, "created")));
  expect(await recordItems()).toEqual([
    expect.objectContaining({
      userAgentId: x.agent.agentId,
      sourceRef: { source: "record_event", entityId: task.entityId, activityId: created!.id },
      dedupeKey: wakeDedupeKeys.recordEvent(task.entityId, created!.id),
      body: `Your owner made you the assignee of task ${task.entityId}.`,
    }),
  ]);
});
