import { ValidationError } from "../../../errors";
import { agentRequests, agentTurns } from "../../../schema";
import { agentWorkFixture, ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { chargeTool } from "./goal-budget";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("only executed approvals replenish private proposal slots, up to eight per goal", async () => {
  const x = await agentWorkFixture(f);
  const owner = await ownerAgentWork(f.db, x.owner);
  const request = await x.propose(
    "create_project",
    {
      requestId: crypto.randomUUID(),
      name: "Launch",
    },
    dmTurn(x.dm.id),
  );
  const [turn] = await f.db
    .select({ id: agentTurns.id, session: agentTurns.sessionId })
    .from(agentTurns)
    .innerJoin(agentRequests, eq(agentRequests.turnId, agentTurns.id))
    .where(eq(agentRequests.id, request));
  const charge = () => chargeTool(f.db, turn!.session, true, false);
  for (let i = 0; i < 4; i++) await charge();
  expect(await rejection(charge())).toBeInstanceOf(ValidationError);
  expect((await owner.approveProposal(request)).result.outcome.status).toBe("executed");
  await charge();
  expect(await rejection(charge())).toBeInstanceOf(ValidationError);
  const [root] = await f.db.select().from(agentTurns).where(eq(agentTurns.id, turn!.id));
  expect(root?.goalProposals).toBe(5);
  for (let i = 0; i < 4; i++) {
    const next = await x.propose(
      "create_project",
      {
        requestId: crypto.randomUUID(),
        name: `Phase ${i}`,
      },
      dmTurn(x.dm.id),
    );
    const [row] = await f.db.select().from(agentRequests).where(eq(agentRequests.id, next));
    await f.db
      .update(agentTurns)
      .set({ goalTurnId: turn!.id })
      .where(eq(agentTurns.id, row!.turnId));
    expect((await owner.approveProposal(next)).result.outcome.status).toBe("executed");
  }
  for (let i = 0; i < 3; i++) await charge();
  expect(await rejection(charge())).toBeInstanceOf(ValidationError);
});
