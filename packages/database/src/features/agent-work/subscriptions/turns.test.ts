import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import type { ServerToolName } from "@substrate/contracts/agent-tools/tools";

import { agentRequests, tasks } from "../../../schema";
import { subscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { executeAgentTool } from "../../../testing/agent-work/tool-execution";
import { setupDatabase } from "../../../testing/database/database";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function subscriptionTurn() {
  const x = await subscriptionFixture(f);
  const root = await f.messaging("alice").sendMessage(x.dm.id, "Reports here");
  const destination = { conversationId: x.dm.id, threadId: root.id };
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    instructions: "Watch it.",
    destination,
  });
  const turn = await x.turn({ ...x.turnIn(subscription), destination });
  const execute = async (tool: ServerToolName, input: WorkspaceApiRequest["input"]) =>
    (
      await executeAgentTool(
        f.db,
        { ...x.agentIdentity, installationId: x.agent.identity.installationId },
        tool,
        input,
        turn,
      )
    ).result;
  const projectTasks = () =>
    f.db.select().from(tasks).where(eq(tasks.projectEntityId, x.project.entityId));
  return { ...x, execute, projectTasks };
}

test("an agent's own subscription turn replies and changes records at once", async () => {
  const x = await subscriptionTurn();
  expect(await x.execute("reply", { requestId: crypto.randomUUID(), body: "Done." })).toMatchObject(
    { tool: "reply" },
  );
  expect(
    await x.execute("create_task", {
      requestId: crypto.randomUUID(),
      projectId: x.project.entityId,
      title: "Follow up",
    }),
  ).toMatchObject({ tool: "create_task" });
  expect(await x.projectTasks()).toHaveLength(2);
  expect(await f.db.select().from(agentRequests)).toEqual([]);
});

test("a deletion in a subscription turn still waits for the owner", async () => {
  const x = await subscriptionTurn();
  const result = await x.execute("delete_records", {
    requestId: crypto.randomUUID(),
    recordType: "task",
    recordIds: [x.task.entityId],
  });
  expect("pending" in result).toBe(true);
  expect(await x.projectTasks()).toHaveLength(1);
  const [proposal] = await f.db.select().from(agentRequests);
  expect(proposal).toMatchObject({ kind: "proposal", status: "pending" });
});
