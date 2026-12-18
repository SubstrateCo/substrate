import { sessionKeys } from "@substrate/contracts/agent-work";
import { defaultExecutionLimits } from "@substrate/contracts/agents";

import { ValidationError } from "../../../errors";
import { agentRequests, agentTurns, userAgents } from "../../../schema";
import { agentWorkFixture, ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { dmTurn, routineTurn, threadTurn, type TurnSpec } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { chargeTool } from "./goal-budget";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function proposeDeletion(
  x: Awaited<ReturnType<typeof agentWorkFixture>>,
  spec: TurnSpec,
  name: string,
) {
  const project = await f.forActor(f.alice).projects.create({ name });
  await f.forActor(f.alice).projects.archive(project.entityId);
  return x.propose(
    "delete_records",
    { requestId: crypto.randomUUID(), recordType: "project", recordIds: [project.entityId] },
    spec,
  );
}

test("editing execution limits changes live tool and proposal checks without resetting usage", async () => {
  const x = await agentWorkFixture(f);
  const request = await proposeDeletion(x, dmTurn(x.dm.id), "Plan");
  const [turn] = await f.db
    .select({ session: agentTurns.sessionId })
    .from(agentTurns)
    .innerJoin(agentRequests, eq(agentRequests.turnId, agentTurns.id))
    .where(eq(agentRequests.id, request));
  const charge = (proposal = false) => chargeTool(f.db, turn!.session, proposal);
  const limits = (tools: number | null, proposals: number | null) =>
    f.db
      .update(userAgents)
      .set({
        executionLimits: { ...defaultExecutionLimits, tools, proposals, reviewedProposals: null },
      })
      .where(eq(userAgents.id, x.agent.agentId));
  await limits(2, 1);
  await charge(true);
  expect(await rejection(charge(true))).toBeInstanceOf(ValidationError);
  await charge();
  expect(await rejection(charge())).toBeInstanceOf(ValidationError);
  await limits(null, null);
  await charge(true);
  await limits(3, 2);
  expect(await rejection(charge())).toBeInstanceOf(ValidationError);
});

test("only executed approvals replenish proposal slots, up to eight per goal", async () => {
  const x = await agentWorkFixture(f);
  const owner = await ownerAgentWork(f.db, x.owner);
  const request = await proposeDeletion(x, dmTurn(x.dm.id), "Launch");
  const [turn] = await f.db
    .select({ id: agentTurns.id, session: agentTurns.sessionId })
    .from(agentTurns)
    .innerJoin(agentRequests, eq(agentRequests.turnId, agentTurns.id))
    .where(eq(agentRequests.id, request));
  const charge = () => chargeTool(f.db, turn!.session, true);
  for (let i = 0; i < 4; i++) await charge();
  expect(await rejection(charge())).toBeInstanceOf(ValidationError);
  expect((await owner.approveProposal(request)).result.outcome.status).toBe("executed");
  await charge();
  expect(await rejection(charge())).toBeInstanceOf(ValidationError);
  const [root] = await f.db.select().from(agentTurns).where(eq(agentTurns.id, turn!.id));
  expect(root?.goalProposals).toBe(5);
  for (let i = 0; i < 4; i++) {
    const next = await proposeDeletion(x, dmTurn(x.dm.id), `Phase ${i}`);
    const [row] = await f.db.select().from(agentRequests).where(eq(agentRequests.id, next));
    await f.db
      .update(agentTurns)
      .set({ goalTurnId: turn!.id })
      .where(eq(agentTurns.id, row!.turnId!));
    expect((await owner.approveProposal(next)).result.outcome.status).toBe("executed");
  }
  for (let i = 0; i < 3; i++) await charge();
  expect(await rejection(charge())).toBeInstanceOf(ValidationError);
});

for (const context of ["background_dm", "shared_thread", "routine", "subscription"] as const)
  test(`executed approvals replenish only their goal across sessions, within the reviewed cap: ${context}`, async () => {
    const x = await agentWorkFixture(f);
    const owner = await ownerAgentWork(f.db, x.owner);
    await f.db
      .update(userAgents)
      .set({
        executionLimits: {
          ...defaultExecutionLimits,
          proposals: 1,
          reviewedProposals: 2,
          tools: 20,
        },
      })
      .where(eq(userAgents.id, x.agent.agentId));
    const channel = await x.alice.createConversation({ kind: "channel", name: "Reviews" });
    const rootMessage = await x.alice.sendMessage(channel.id, "Review these changes");
    const subscription =
      context === "subscription"
        ? (
            await owner.createSubscription({
              userAgentId: x.agent.agentId,
              scope: "type",
              recordTypes: ["task"],
              events: ["progress"],
              instructions: "Review task changes.",
            })
          ).result
        : null;
    let spec: TurnSpec;
    if (context === "background_dm") spec = dmTurn(x.dm.id, "unattended");
    else if (context === "shared_thread") spec = threadTurn(channel.id, rootMessage.id);
    else if (subscription)
      spec = {
        key: sessionKeys.subscription(subscription.id),
        kind: "unattended",
        origin: null,
        destination: subscription.destination,
      };
    else spec = routineTurn({ conversationId: channel.id, threadId: rootMessage.id });
    const root = await x.turn(spec);
    const [rootRow] = await f.db.select().from(agentTurns).where(eq(agentTurns.id, root.turnId));
    const charge = () => chargeTool(f.db, rootRow!.sessionId, true);
    const ownRequest = await proposeDeletion(x, spec, "Own goal");
    await charge();
    expect(await rejection(charge())).toBeInstanceOf(ValidationError);

    const otherSpec = dmTurn(x.dm.id);
    const other = await x.turn(otherSpec);
    const otherRequest = await proposeDeletion(x, otherSpec, "Another goal");
    expect((await owner.approveProposal(otherRequest)).result.outcome.status).toBe("executed");
    // A different goal's executed approval cannot increase the root's allowance.
    // The background DM shares its session with that other goal, so restore its live turn.
    await f.db
      .update(agentTurns)
      .set({ status: "completed" })
      .where(eq(agentTurns.id, other.turnId));
    await f.db.update(agentTurns).set({ status: "running" }).where(eq(agentTurns.id, root.turnId));
    expect(await rejection(charge())).toBeInstanceOf(ValidationError);

    expect((await owner.approveProposal(ownRequest)).result.outcome.status).toBe("executed");
    // A continuation in a different session spends the same goal's reviewed allowance.
    const continuationMessage = await x.alice.sendMessage(channel.id, "Continue the review");
    const continuedSpec = threadTurn(channel.id, continuationMessage.id);
    const continued = await x.turn(continuedSpec);
    await f.db
      .update(agentTurns)
      .set({ goalTurnId: root.turnId })
      .where(eq(agentTurns.id, continued.turnId));
    const [continuedRow] = await f.db
      .select()
      .from(agentTurns)
      .where(eq(agentTurns.id, continued.turnId));
    const chargeContinued = () => chargeTool(f.db, continuedRow!.sessionId, true);
    await chargeContinued();
    const continuedRequest = await proposeDeletion(x, continuedSpec, "Same goal");
    expect((await owner.approveProposal(continuedRequest)).result.outcome.status).toBe("executed");
    expect(await rejection(chargeContinued())).toBeInstanceOf(ValidationError);
    const [budget] = await f.db.select().from(agentTurns).where(eq(agentTurns.id, root.turnId));
    expect(budget?.goalProposals).toBe(2);
  });
