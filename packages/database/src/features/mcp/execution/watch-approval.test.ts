import { AccessDeniedError, ValidationError } from "../../../errors";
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
      "create_subscriptions",
      {
        requestId: crypto.randomUUID(),
        records: [
          {
            scope: "record",
            recordId,
            stopOnCompletion: true,
            instructions: "Report when shipped.",
          },
        ],
      },
      dmTurn(x.dm.id),
    );
  expect(await rejection(propose(project.entityId))).toBeInstanceOf(ValidationError);
  const pending = await propose(task.entityId);
  const owner = await ownerAgentWork(f.db, x.owner);
  expect((await owner.approveProposal(pending)).result.outcome).toMatchObject({
    status: "executed",
    result: { records: [{ created: true, stopOnCompletion: true }] },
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
    "create_subscriptions",
    {
      requestId: crypto.randomUUID(),
      records: [
        {
          scope: "container",
          recordId: project.entityId,
          instructions: "Report blockers",
        },
      ],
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
    x.propose(
      "delete_subscriptions",
      { requestId: crypto.randomUUID(), recordIds: [subscriptionId] },
      dmTurn(x.dm.id),
    );
  const stale = await remove();
  const change = await x.propose(
    "update_subscriptions",
    {
      requestId: crypto.randomUUID(),
      updates: [{ recordId: subscriptionId, changes: { instructions: "Only urgent blockers" } }],
    },
    dmTurn(x.dm.id),
  );
  expect((await owner.approveProposal(change)).result.outcome.status).toBe("executed");
  expect((await owner.approveProposal(stale)).result.outcome.status).toBe("failed");
  expect(await watches()).toMatchObject([{ instructions: "Only urgent blockers" }]);
  expect((await owner.approveProposal(await remove())).result.outcome.status).toBe("executed");
  expect(await watches()).toHaveLength(0);
});

test("subscription proposals check destinations on every create and update item", async () => {
  const x = await mcpFixture(f);
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Ship" });
  const base = { scope: "record", recordId: task.entityId, instructions: "Watch." };
  expect(
    await rejection(
      x.propose(
        "create_subscriptions",
        {
          requestId: crypto.randomUUID(),
          records: [
            base,
            {
              ...base,
              recordId: project.entityId,
              destination: { conversationId: x.dm.id, threadId: null },
            },
          ],
        },
        dmTurn(x.dm.id),
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(agentSubscriptions)).toEqual([]);
  const owner = await ownerAgentWork(f.db, x.owner);
  const pending = await x.propose(
    "create_subscriptions",
    {
      requestId: crypto.randomUUID(),
      records: [base],
    },
    dmTurn(x.dm.id),
  );
  expect((await owner.approveProposal(pending)).result.outcome.status).toBe("executed");
  const [watch] = await f.db.select().from(agentSubscriptions);
  expect(
    await rejection(
      x.propose(
        "update_subscriptions",
        {
          requestId: crypto.randomUUID(),
          updates: [
            {
              recordId: watch!.id,
              changes: { destination: { conversationId: x.dm.id, threadId: null } },
            },
          ],
        },
        dmTurn(x.dm.id),
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("a changed later subscription makes an entire removal proposal stale", async () => {
  const x = await mcpFixture(f);
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Ship" });
  const owner = await ownerAgentWork(f.db, x.owner);
  const pending = await x.propose(
    "create_subscriptions",
    {
      requestId: crypto.randomUUID(),
      records: [
        { scope: "record", recordId: task.entityId, instructions: "Task." },
        { scope: "container", recordId: project.entityId, instructions: "Project." },
      ],
    },
    dmTurn(x.dm.id),
  );
  expect((await owner.approveProposal(pending)).result.outcome.status).toBe("executed");
  const watches = await f.db.select().from(agentSubscriptions);
  const remove = await x.propose(
    "delete_subscriptions",
    {
      requestId: crypto.randomUUID(),
      recordIds: watches.map((watch) => watch.id),
    },
    dmTurn(x.dm.id),
  );
  await owner.updateSubscription(watches[1]!.id, { instructions: "New owner instruction." });
  expect((await owner.approveProposal(remove)).result.outcome.status).toBe("failed");
  expect((await f.db.select().from(agentSubscriptions)).map((watch) => watch.id).sort()).toEqual(
    watches.map((watch) => watch.id).sort(),
  );
});
