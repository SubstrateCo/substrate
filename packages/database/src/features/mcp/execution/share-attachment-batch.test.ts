import { organizationApps } from "../../../core/apps/schema";
import { AccessDeniedError } from "../../../errors";
import { measureDatabaseWork } from "../../../measurement";
import { entityAttachments, storedFiles } from "../../../schema";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { dmToolsFixture, mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { agentRequests } from "../../agent-work/requests/requests.schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("a blocked interface source review leaves every grant in a share batch unchanged", async () => {
  const x = await dmToolsFixture(f);
  const alice = f.forActor(f.alice);
  await f.db
    .insert(organizationApps)
    .values({
      organizationId: f.orgA,
      appId: "tables",
      enabled: true,
    })
    .onConflictDoNothing();
  const columnId = crypto.randomUUID();
  const table = await alice.tables.create({
    requestId: crypto.randomUUID(),
    name: "Private source",
    columns: [{ id: columnId, name: "Name", type: "text", multiline: false }],
  });
  const created = await x.call("create_interfaces", {
    requestId: crypto.randomUUID(),
    records: [
      {
        name: "View",
        definition: {
          sources: [
            { key: "source", tableId: table.entityId, columns: [columnId], optional: false },
          ],
          root: { type: "Text", props: { text: "Plan" } },
        },
      },
    ],
  });
  if (!("records" in created)) throw new Error("Expected batch interfaces");
  const view = created.records[0]!.detail;
  const project = await alice.projects.create({ name: "First" });
  expect(
    await x.call("share_records", {
      requestId: crypto.randomUUID(),
      updates: [project.entityId, view.interfaceId!].map((recordId) => ({
        recordId,
        actorId: f.bob,
        level: "view",
      })),
    }),
  ).toMatchObject({
    records: [
      { recordId: project.entityId, shared: false },
      { recordId: view.interfaceId, shared: false, review: { ready: false } },
    ],
  });
  expect(await rejection(f.accessLevel(f.bob, project.entityId))).toBeInstanceOf(AccessDeniedError);
  expect(await alice.interfaces.previewShare(view.interfaceId!, f.bob)).toMatchObject({
    ready: false,
    missing: [{ tableId: table.entityId }],
  });
  expect(await f.forActor(f.bob).interfaces.list()).toHaveLength(0);
});

test("share batches roll back earlier grants on failure and replay ordered results", async () => {
  const x = await mcpFixture(f);
  const alice = f.forActor(f.alice);
  const first = await alice.projects.create({ name: "First" });
  const second = await alice.projects.create({ name: "Second" });
  const turn = dmTurn(x.dm.id);
  const input = {
    requestId: crypto.randomUUID(),
    updates: [first, second].map((project) => ({
      recordId: project.entityId,
      actorId: f.bob,
      level: "view" as const,
    })),
  };
  expect(
    await rejection(
      x.call(
        "share_records",
        {
          ...input,
          updates: [input.updates[0]!, { ...input.updates[1]!, actorId: x.agent.actorId }],
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(f.accessLevel(f.bob, first.entityId))).toBeInstanceOf(AccessDeniedError);
  const result = await x.call("share_records", input, turn);
  expect(result).toEqual({ records: input.updates });
  expect(await x.call("share_records", input, turn)).toEqual(result);
  expect(await f.accessLevel(f.bob, second.entityId)).toBe("view");
});

test("sharing more projects with one person keeps proposal reads bounded and review order intact", async () => {
  const x = await mcpFixture(f);
  const alice = f.forActor(f.alice);
  const updates: { recordId: string; actorId: string; level: string }[] = [];
  for (let i = 0; i < 10; i++) {
    const project = await alice.projects.create({ name: `Project ${i}` });
    updates.push({ recordId: project.entityId, actorId: f.bob, level: "edit" });
  }
  const turn = dmTurn(x.dm.id);
  const propose = (size: number) =>
    measureDatabaseWork(() =>
      x.propose(
        "share_records",
        { requestId: crypto.randomUUID(), updates: updates.slice(0, size) },
        turn,
      ),
    );
  await x.turn(turn);
  const one = await propose(1);
  const many = await propose(10);
  const [request] = await f.db
    .select({ payload: agentRequests.payload, basis: agentRequests.targetBasis })
    .from(agentRequests)
    .where(eq(agentRequests.id, many.result));
  expect(request?.payload).toMatchObject({
    summary: expect.stringMatching(/Project 0.*Project 9/),
  });
  expect(Object.keys(request?.basis?.shareGrants ?? {}).sort()).toEqual(
    updates.map((item) => item.recordId).sort(),
  );
  expect(many.statements).toBeLessThanOrEqual(one.statements);
  expect(one.statements).toBeLessThanOrEqual(13);
});

test("share proposals snapshot every batch member's grants", async () => {
  const x = await mcpFixture(f);
  const alice = f.forActor(f.alice);
  const first = await alice.projects.create({ name: "First" });
  const second = await alice.projects.create({ name: "Second" });
  const input = {
    requestId: crypto.randomUUID(),
    updates: [first, second].map((project) => ({
      recordId: project.entityId,
      actorId: f.bob,
      level: "edit",
    })),
  };
  const pending = await x.propose("share_records", input, dmTurn(x.dm.id));
  await alice.projects.share(second.entityId, f.bob, "view");
  const owner = await ownerAgentWork(f.db, x.owner);
  expect((await owner.approveProposal(pending)).result.outcome.status).toBe("failed");
  expect(await rejection(f.accessLevel(f.bob, first.entityId))).toBeInstanceOf(AccessDeniedError);
  const fresh = await x.propose("share_records", input, dmTurn(x.dm.id));
  expect((await owner.approveProposal(fresh)).result.outcome.status).toBe("executed");
  expect(await f.accessLevel(f.bob, first.entityId)).toBe("edit");
  expect(await f.accessLevel(f.bob, second.entityId)).toBe("edit");
});

test("attachment batches roll back on a later source failure and bind every destination audience", async () => {
  const x = await mcpFixture(f);
  const alice = f.forActor(f.alice);
  const projects = await Promise.all([
    alice.projects.create({ name: "First" }),
    alice.projects.create({ name: "Second" }),
  ]);
  const tasks = [];
  for (const project of projects)
    tasks.push(await alice.tasks.create({ projectEntityId: project.entityId, title: "Review" }));
  const fileId = crypto.randomUUID();
  await f.db.insert(storedFiles).values({
    id: fileId,
    organizationId: f.orgA,
    uploadedByActorEntityId: x.agent.actorId,
    purpose: "file",
    filename: "checks.csv",
    contentType: "text/csv",
    size: 6,
    objectKey: `objects/${crypto.randomUUID()}`,
    sha256: "a".repeat(64),
  });
  const input = {
    requestId: crypto.randomUUID(),
    records: tasks.map((task) => ({
      recordId: task.entityId,
      file: { type: "uploaded_file", fileId },
    })),
  };
  expect(
    await rejection(
      x.call(
        "attach_files",
        {
          ...input,
          records: [
            input.records[0]!,
            {
              ...input.records[1]!,
              file: { type: "uploaded_file", fileId: crypto.randomUUID() },
            },
          ],
        },
        dmTurn(x.dm.id),
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(entityAttachments)).toHaveLength(0);
  const pending = await x.propose("attach_files", input, dmTurn(x.dm.id));
  await alice.projects.share(projects[1]!.entityId, f.bob, "view");
  const owner = await ownerAgentWork(f.db, x.owner);
  expect((await owner.approveProposal(pending)).result.outcome.status).toBe("failed");
  expect(await f.db.select().from(entityAttachments)).toHaveLength(0);
  const result = await x.call("attach_files", input, dmTurn(x.dm.id, "unattended"));
  expect(result).toMatchObject({
    records: [
      { file: { recordId: tasks[0]!.entityId }, changed: true },
      { file: { recordId: tasks[1]!.entityId }, changed: true },
    ],
  });
  expect(await x.call("attach_files", input, dmTurn(x.dm.id, "unattended"))).toEqual(result);
  expect(await f.db.select().from(entityAttachments)).toHaveLength(2);
});
