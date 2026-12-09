import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError } from "../../../errors";
import { agentWorkItems, entityGrants } from "../../../schema";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { setupDatabase } from "../../../testing/database/database";
import { recordFixtures } from "../../../testing/records";
import { rejection } from "../../../testing/rejection";
import { ensureDiscussion } from "../discussions";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

for (const type of ["task", "deal", "company"] as const) {
  test(`${type} commenters add and remove only their own agents without changing record grants`, async () => {
    const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
    const record = await recordFixtures[type](ctx);
    const id = await ensureDiscussion(ctx, record.entityId);
    const agent = await ownedAgent(f);
    const other = await ownedAgent(f, "bob", "Other");
    const chat = f.messaging("alice");
    const grants = await f.db.select().from(entityGrants);
    await chat.addAgent(id, agent.agentId);
    expect((await chat.listConversations(id)).find((row) => row.id === id)).toMatchObject({
      canManage: false,
      members: expect.arrayContaining([expect.objectContaining({ actorId: agent.actorId })]),
    });
    expect(await rejection(chat.addAgent(id, other.agentId))).toBeInstanceOf(AccessDeniedError);
    await chat.removeAgent(id, agent.actorId);
    expect(
      (await chat.listConversations(id)).find((row) => row.id === id)?.members,
    ).not.toContainEqual(expect.objectContaining({ actorId: agent.actorId }));
    expect(await f.db.select().from(entityGrants)).toEqual(grants);
  });
}

test("discussion agent membership cannot bypass record access or wake after revocation", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Private" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Discussion" });
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const id = await ensureDiscussion(ctx, task.entityId);
  const agent = await ownedAgent(f, "bob");
  const bob = f.messaging("bob");
  expect(await rejection(bob.addAgent(id, agent.agentId))).toBeInstanceOf(AccessDeniedError);
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  expect(await rejection(bob.addAgent(id, agent.agentId))).toBeInstanceOf(AccessDeniedError);
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "comment",
  });
  const root = await bob.sendMessage(id, "Notes");
  await bob.addAgent(id, agent.agentId);
  expect(await rejection(f.messaging("alice").removeAgent(id, agent.actorId))).toBeInstanceOf(
    AccessDeniedError,
  );
  await f.messaging("bob", f.orgA, agent.actorId).sendMessage(id, "I can reply", root.id);
  await f.db.delete(entityGrants).where(eq(entityGrants.actorEntityId, f.bob));
  expect(await rejection(bob.listMessages(id))).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(f.messaging("bob", f.orgA, agent.actorId).listMessages(id)),
  ).toBeInstanceOf(AccessDeniedError);
  await f.messaging("alice").sendMessage(id, `@[agent:${agent.actorId}] Not my agent`);
  expect(await f.db.select().from(agentWorkItems)).toEqual([]);
});
