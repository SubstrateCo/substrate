import { entityGrants } from "../../../core/permissions/schema";
import { AccessDeniedError } from "../../../errors";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("sharing waits for review and rejects changed grants and agent recipients", async () => {
  const x = await mcpFixture(f);
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  const propose = (actorId: string) =>
    x.propose(
      "share_records",
      {
        requestId: crypto.randomUUID(),
        recordId: project.entityId,
        actorId,
        level: "edit",
      },
      dmTurn(x.dm.id),
    );
  const grants = () =>
    f.db.select().from(entityGrants).where(eq(entityGrants.entityId, project.entityId));
  expect(await rejection(propose(x.agent.actorId))).toBeInstanceOf(AccessDeniedError);
  const pending = await propose(f.bob);
  expect(await grants()).toHaveLength(1);
  await alice.projects.share(project.entityId, f.bob, "view");
  const owner = await ownerAgentWork(f.db, x.owner);
  expect((await owner.approveProposal(pending)).result.outcome.status).toBe("failed");
  expect(await grants()).toContainEqual(
    expect.objectContaining({ actorEntityId: f.bob, level: "view" }),
  );
  expect((await owner.approveProposal(await propose(f.bob))).result.outcome.status).toBe(
    "executed",
  );
  expect(await grants()).toContainEqual(
    expect.objectContaining({ actorEntityId: f.bob, level: "edit" }),
  );
});
