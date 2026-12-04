import { AccessDeniedError } from "../../errors";
import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { member } from "../organizations/schema";
import { RepositoryContext } from "../repository-context";
import { entityReaders } from "./visibility";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();

test("owner and admin roles never replace a project grant, including children and discussions", async () => {
  await f.verifyEmails();
  const bob = f.forActor(f.bob);
  const project = await bob.projects.create({ name: "Private project" });
  const task = await bob.tasks.create({ projectEntityId: project.entityId, title: "Private task" });
  const discussion = await bob.tasks.ensureDiscussion(task.entityId, project.entityId);
  const alice = f.forActor(f.alice);
  for (const role of ["owner", "admin", "member,admin"]) {
    await f.db.update(member).set({ role }).where(eq(member.userId, "alice"));
    expect(await alice.projects.list()).toEqual([]);
    expect(await rejection(alice.projects.getDetail(project.entityId))).toBeInstanceOf(
      AccessDeniedError,
    );
    expect(await rejection(alice.tasks.get(task.entityId))).toBeInstanceOf(AccessDeniedError);
    expect(
      await rejection(alice.projects.share(project.entityId, f.alice, "owner")),
    ).toBeInstanceOf(AccessDeniedError);
    expect(await rejection(f.messaging("alice").listMessages(discussion))).toBeInstanceOf(
      AccessDeniedError,
    );
    const readers = await f.db.execute<{ id: string }>(
      sql`SELECT entity_id AS id FROM (${entityReaders(f.orgA, project.entityId)}) r`,
    );
    expect(readers.map((row) => row.id)).toEqual([f.bob]);
  }
  await bob.projects.share(project.entityId, f.alice, "view");
  expect((await alice.projects.list()).map((row) => row.entityId)).toEqual([project.entityId]);
  expect((await alice.projects.getDetail(project.entityId)).level).toBe("view");
  expect(await f.messaging("alice").listMessages(discussion)).toEqual([]);
  expect(
    await rejection(alice.projects.update(project.entityId, { name: "No", description: "" })),
  ).toBeInstanceOf(AccessDeniedError);
  await bob.projects.revoke(project.entityId, f.alice);
  expect(await alice.projects.list()).toEqual([]);
});

test("an admin's agent needs its owner's explicit resource access", async () => {
  const agent = await ownedAgent(f);
  const project = await f.forActor(f.bob).projects.create({ name: "Private project" });
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: agent.actorId });
  expect(await rejection(ctx.requireAccess(project.entityId, "view"))).toBeInstanceOf(
    AccessDeniedError,
  );
  await f
    .forActor(f.bob)
    .permissions.grant({ entityId: project.entityId, actorEntityId: f.alice, level: "edit" });
  expect((await ctx.requireAccess(project.entityId, "edit")).level).toBe("edit");
});
