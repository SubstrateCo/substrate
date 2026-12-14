import { AccessDeniedError } from "../../../errors";
import { entityAttachments, storedFiles } from "../../../schema";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";

const f = setupDatabase();

async function fixture() {
  const x = await mcpFixture(f);
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Review" });
  const fileId = crypto.randomUUID();
  await f.db.insert(storedFiles).values({
    id: fileId,
    organizationId: f.orgA,
    uploadedByActorEntityId: x.agent.actorId,
    purpose: "file",
    filename: "checks.csv",
    contentType: "text/csv",
    size: 6,
    objectKey: crypto.randomUUID(),
    sha256: "a".repeat(64),
  });
  const propose = (id: string) =>
    x.propose(
      "attach_file",
      {
        requestId: crypto.randomUUID(),
        recordId: task.entityId,
        file: { type: "uploaded_file", fileId: id },
      },
      dmTurn(x.dm.id),
    );
  return { ...x, project, task, fileId, propose };
}

test("attachment approval requires a real agent upload and the original audience", async () => {
  const x = await fixture();
  expect(await rejection(x.propose(crypto.randomUUID()))).toBeInstanceOf(AccessDeniedError);
  const pending = await x.propose(x.fileId);
  expect(await f.db.select().from(entityAttachments)).toHaveLength(0);
  await f.forActor(f.alice).projects.share(x.project.entityId, f.bob, "view");
  const owner = await ownerAgentWork(f.db, x.owner);
  expect((await owner.approveProposal(pending)).result.outcome.status).toBe("failed");
  expect(await f.db.select().from(entityAttachments)).toHaveLength(0);
  const fresh = await x.propose(x.fileId);
  expect((await owner.approveProposal(fresh)).result.outcome.status).toBe("executed");
  expect(await f.db.select().from(entityAttachments)).toMatchObject([
    { entityId: x.task.entityId, fileId: x.fileId },
  ]);
});
