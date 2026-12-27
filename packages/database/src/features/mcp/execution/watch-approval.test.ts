import { ValidationError } from "../../../errors";
import { agentSubscriptions } from "../../../schema";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("only a single task can be reviewed for automatic watch retirement", async () => {
  const x = await mcpFixture(f);
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Ship" });
  const propose = (recordId: string) =>
    x.propose(
      "subscribe",
      {
        requestId: crypto.randomUUID(),
        scope: "record",
        recordId,
        stopOnCompletion: true,
        instructions: "Report when shipped.",
      },
      dmTurn(x.dm.id),
    );
  expect(await rejection(propose(project.entityId))).toBeInstanceOf(ValidationError);
  const pending = await propose(task.entityId);
  const owner = await ownerAgentWork(f.db, x.owner);
  expect((await owner.approveProposal(pending)).result.outcome).toMatchObject({
    status: "executed",
    result: { created: true, stopOnCompletion: true },
  });
});

test("a proposed project watch starts only after approval and reports privately", async () => {
  const x = await mcpFixture(f);
  const project = await f.forActor(f.alice).projects.create({ name: "Launch" });
  const watches = () =>
    f.db
      .select()
      .from(agentSubscriptions)
      .where(eq(agentSubscriptions.scopeEntityId, project.entityId));
  const pending = await x.propose(
    "subscribe",
    {
      requestId: crypto.randomUUID(),
      scope: "container",
      recordId: project.entityId,
      instructions: "Report blockers",
    },
    dmTurn(x.dm.id),
  );
  expect(await watches()).toHaveLength(0);
  const owner = await ownerAgentWork(f.db, x.owner);
  expect((await owner.approveProposal(pending)).result.outcome.status).toBe("executed");
  expect(await watches()).toMatchObject([
    {
      userAgentId: x.agent.agentId,
      destinationConversationId: x.dm.id,
      instructions: "Report blockers",
      mode: "observation",
      status: "active",
    },
  ]);
  const subscriptionId = (await watches())[0]!.id;
  const remove = () =>
    x.propose("unsubscribe", { requestId: crypto.randomUUID(), subscriptionId }, dmTurn(x.dm.id));
  const stale = await remove();
  const change = await x.propose(
    "update_subscription",
    {
      requestId: crypto.randomUUID(),
      subscriptionId,
      instructions: "Only urgent blockers",
    },
    dmTurn(x.dm.id),
  );
  expect((await owner.approveProposal(change)).result.outcome.status).toBe("executed");
  expect((await owner.approveProposal(stale)).result.outcome.status).toBe("failed");
  expect(await watches()).toMatchObject([{ instructions: "Only urgent blockers" }]);
  expect((await owner.approveProposal(await remove())).result.outcome.status).toBe("executed");
  expect(await watches()).toHaveLength(0);
});
