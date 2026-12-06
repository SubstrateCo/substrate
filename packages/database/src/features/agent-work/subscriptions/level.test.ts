import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import type { ServerToolName } from "@substrate/contracts/agent-tools/tools";
import type { SubscriptionLevel } from "@substrate/contracts/agent-work";

import { ValidationError } from "../../../errors";
import { measureDatabaseWork } from "../../../measurement";
import { agentRequests, tasks } from "../../../schema";
import { subscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { executeAgentTool } from "../../mcp/execution/execution";
import { updateSubscription, type SubscriptionRow } from "./subscriptions";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function levelFixture(level: SubscriptionLevel) {
  const x = await subscriptionFixture(f);
  const root = await f.messaging("alice").sendMessage(x.dm.id, "Reports here");
  const subscription = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    level,
    instructions: "Watch it.",
    destination: { conversationId: x.dm.id, threadId: root.id },
  });
  const spec = {
    ...x.turnIn(subscription),
    destination: { conversationId: x.dm.id, threadId: root.id },
  };
  const execute = async (tool: ServerToolName, input: WorkspaceApiRequest["input"]) =>
    (
      await executeAgentTool(
        f.db,
        { ...x.agentIdentity, installationId: x.agent.identity.installationId },
        tool,
        input,
        await x.turn(spec),
      )
    ).result;
  const reply = () => execute("reply", { requestId: crypto.randomUUID(), body: "Done." });
  const createTask = () =>
    execute("create_task", {
      requestId: crypto.randomUUID(),
      projectId: x.project.entityId,
      title: "Follow up",
    });
  const taskCount = async () =>
    (await f.db.select().from(tasks).where(eq(tasks.projectEntityId, x.project.entityId))).length;
  return { ...x, subscription, reply, createTask, taskCount, execute };
}

async function refusal(work: Promise<unknown>, level: SubscriptionLevel) {
  const error = await rejection(work);
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toContain(`runs at the ${level} level`);
  expect(error.message).toContain("Your owner can raise the level");
}

test("an observe turn reads, but neither replies nor writes", async () => {
  const x = await levelFixture("observe");
  const recorded = recordQueries();
  const measured = await measureDatabaseWork(async () =>
    executeAgentTool(
      recorded.db,
      { ...x.agentIdentity, installationId: x.agent.identity.installationId },
      "get_record",
      { recordId: x.task.entityId },
      await x.turn(x.turnIn(x.subscription)),
    ),
  );
  expect("output" in measured.result.result).toBe(true);
  // The call's identity read gives the turn's level. Baseline: a separate subscription read.
  expect(recorded.queries.filter((query) => query.startsWith('select "level"'))).toEqual([]);
  await refusal(x.reply(), "observe");
  await refusal(x.createTask(), "observe");
  expect(await x.taskCount()).toBe(1);
});

test("a report turn replies, but does not write", async () => {
  const x = await levelFixture("report");
  expect(await x.reply()).toMatchObject({ tool: "reply" });
  await refusal(x.createTask(), "report");
  expect(await x.taskCount()).toBe(1);
});

test("a propose turn's record write waits for the owner, even when the tool needs no approval", async () => {
  const x = await levelFixture("propose");
  const result = await x.createTask();
  expect("pending" in result).toBe(true);
  expect(await x.taskCount()).toBe(1);
  const [proposal] = await f.db.select().from(agentRequests);
  expect(proposal).toMatchObject({ kind: "proposal", status: "pending" });
});

test("an act turn writes, and a pause during the turn lowers it to observe", async () => {
  const x = await levelFixture("act");
  expect(await x.createTask()).toMatchObject({ tool: "create_task" });
  expect(await x.taskCount()).toBe(2);

  const paused: SubscriptionRow = await x.run((tx) =>
    updateSubscription(tx, x.subscription, { paused: true }, "owner"),
  );
  expect(paused.status).toBe("paused");
  await refusal(x.reply(), "observe");
  await refusal(x.createTask(), "observe");
});
