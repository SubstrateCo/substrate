import { agentRoutines, entities } from "../../../schema";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { routineTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("routine-triggered deletion waits for owner approval even after the schedule is deleted", async () => {
  const x = await mcpFixture(f);
  const repos = f.forActor(f.alice);
  const project = await repos.projects.create({ name: "Work" });
  const task = await repos.tasks.create({ projectEntityId: project.entityId, title: "Old task" });
  const spec = routineTurn({ conversationId: x.dm.id, threadId: null });
  const input = {
    requestId: crypto.randomUUID(),
    recordType: "task",
    recordIds: [task.entityId],
  };
  const deletedAt = async () =>
    (await f.db.select().from(entities).where(eq(entities.entityId, task.entityId)))[0]!.deletedAt;
  const proposal = await x.pending("delete_records", input, spec);
  expect(await deletedAt()).toBeNull();
  await f.db.delete(agentRoutines).where(eq(agentRoutines.userAgentId, x.agent.agentId));
  expect(await x.pending("delete_records", input, spec)).toBe(proposal);
  expect(await deletedAt()).toBeNull();
  const work = await ownerAgentWork(f.db, x.owner);
  expect((await work.approveProposal(proposal)).result.outcome).toMatchObject({
    status: "executed",
    result: { deleted: true, recordType: "task", recordIds: [task.entityId] },
  });
  expect(await deletedAt()).not.toBeNull();
});
