import { realtimeKeys } from "@substrate/contracts/realtime";

import { commit } from "../../../core/effects";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError } from "../../../errors";
import { ActorRepositories } from "../../../repositories";
import { entityGrants, messagingParticipants, userAgents } from "../../../schema";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { setupDatabase } from "../../../testing/database/database";
import { recordFixtures } from "../../../testing/records";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";
import { and, eq, isNull } from "drizzle-orm";

const f = setupDatabase();

async function activeMembers(conversationId: string) {
  const rows = await f.db
    .select({ actorId: messagingParticipants.actorEntityId })
    .from(messagingParticipants)
    .where(
      and(
        eq(messagingParticipants.conversationId, conversationId),
        isNull(messagingParticipants.leftAt),
      ),
    );
  return rows.map((row) => row.actorId);
}

async function projectWithTask(title = "Launch") {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: title });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "First" });
  return { alice, project, task };
}

test("a project agent joins its open task discussions and each one opened later", async () => {
  const { alice, project, task } = await projectWithTask();
  const archived = await alice.tasks.create({ projectEntityId: project.entityId, title: "Old" });
  const existing = await alice.tasks.ensureDiscussion(task.entityId);
  const archivedDiscussion = await alice.tasks.ensureDiscussion(archived.entityId);
  await alice.tasks.setArchived(archived.entityId, true, project.entityId);
  const agent = await ownedAgent(f);

  await f.messaging("alice").addDiscussionAgent(project.entityId, agent.agentId);

  expect(await activeMembers(existing)).toContain(agent.actorId);
  expect(await activeMembers(archivedDiscussion)).not.toContain(agent.actorId);
  const later = await alice.tasks.create({ projectEntityId: project.entityId, title: "Later" });
  const { result: opened, hints } = await commit(f.db, (tx) =>
    new ActorRepositories(tx, {
      organizationId: f.orgA,
      actorEntityId: f.alice,
    }).tasks.ensureDiscussion(later.entityId),
  );
  expect(await activeMembers(opened)).toContain(agent.actorId);
  expect(hints).toContainEqual({
    audience: realtimeKeys.conversation(opened),
    domain: "messaging",
    scope: "members",
  });
  expect(await f.messaging("alice").listDiscussionAgents(project.entityId)).toEqual([
    expect.objectContaining({ actorId: agent.actorId, name: "Research", agentId: agent.agentId }),
  ]);
});

test("an agent with Tasks disabled cannot join project discussions automatically or by hand", async () => {
  const { alice, project, task } = await projectWithTask();
  const agent = await ownedAgent(f);
  const chat = f.messaging("alice");
  await chat.addDiscussionAgent(project.entityId, agent.agentId);
  await f.db
    .update(userAgents)
    .set({ disabledApps: ["tasks"] })
    .where(eq(userAgents.id, agent.agentId));
  const opened = await alice.tasks.ensureDiscussion(task.entityId);
  expect(await activeMembers(opened)).not.toContain(agent.actorId);
  expect(await rejection(chat.addDiscussionAgent(project.entityId, agent.agentId))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("a discussion another person opens still gets the project agent", async () => {
  const { alice, project, task } = await projectWithTask();
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  const agent = await ownedAgent(f);
  await f.messaging("alice").addDiscussionAgent(project.entityId, agent.agentId);

  const opened = await f.forActor(f.bob).tasks.ensureDiscussion(task.entityId);

  expect(await activeMembers(opened)).toContain(agent.actorId);
});

test("only a commenter on the project adds their own agent", async () => {
  const { alice, project } = await projectWithTask();
  const bobAgent = await ownedAgent(f, "bob");
  const bob = f.messaging("bob");
  expect(
    await rejection(bob.addDiscussionAgent(project.entityId, bobAgent.agentId)),
  ).toBeInstanceOf(AccessDeniedError);
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  expect(
    await rejection(bob.addDiscussionAgent(project.entityId, bobAgent.agentId)),
  ).toBeInstanceOf(AccessDeniedError);
  const aliceAgent = await ownedAgent(f, "alice", "Planner");
  expect(
    await rejection(bob.addDiscussionAgent(project.entityId, aliceAgent.agentId)),
  ).toBeInstanceOf(AccessDeniedError);

  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "comment",
  });
  await bob.addDiscussionAgent(project.entityId, bobAgent.agentId);

  expect(await bob.listDiscussionAgents(project.entityId)).toEqual([
    expect.objectContaining({ actorId: bobAgent.actorId, agentId: bobAgent.agentId }),
  ]);
  expect(await f.messaging("alice").listDiscussionAgents(project.entityId)).toEqual([
    expect.objectContaining({ actorId: bobAgent.actorId, agentId: null }),
  ]);
  expect(
    await rejection(f.messaging("alice").removeDiscussionAgent(project.entityId, bobAgent.actorId)),
  ).toBeInstanceOf(AccessDeniedError);
});

test("an agent whose owner lost comment access does not join new discussions", async () => {
  const { alice, project, task } = await projectWithTask();
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "comment",
  });
  const agent = await ownedAgent(f, "bob");
  await f.messaging("bob").addDiscussionAgent(project.entityId, agent.agentId);
  await f.db.delete(entityGrants).where(eq(entityGrants.actorEntityId, f.bob));

  const opened = await alice.tasks.ensureDiscussion(task.entityId);

  expect(await activeMembers(opened)).not.toContain(agent.actorId);
});

test("removing a project agent keeps the discussions it joined and stops later joins", async () => {
  const { alice, project, task } = await projectWithTask();
  const existing = await alice.tasks.ensureDiscussion(task.entityId);
  const agent = await ownedAgent(f);
  const chat = f.messaging("alice");
  await chat.addDiscussionAgent(project.entityId, agent.agentId);

  await chat.removeDiscussionAgent(project.entityId, agent.actorId);

  expect(await activeMembers(existing)).toContain(agent.actorId);
  const later = await alice.tasks.create({ projectEntityId: project.entityId, title: "Later" });
  expect(await activeMembers(await alice.tasks.ensureDiscussion(later.entityId))).not.toContain(
    agent.actorId,
  );
  expect(await chat.listDiscussionAgents(project.entityId)).toEqual([]);
});

test("only containers that pass agents to their discussions take one", async () => {
  const { task } = await projectWithTask();
  const agent = await ownedAgent(f);
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const folder = await recordFixtures.file_folder(ctx);

  for (const id of [task.entityId, folder.entityId])
    expect(
      await rejection(f.messaging("alice").addDiscussionAgent(id, agent.agentId)),
    ).toBeInstanceOf(AccessDeniedError);
});

test("another workspace cannot add an agent to a project or read its agents", async () => {
  const { project } = await projectWithTask();
  const agent = await ownedAgent(f, "outsider", "Partner", f.orgB);
  const outsider = f.messaging("outsider", f.orgB);

  expect(
    await rejection(outsider.addDiscussionAgent(project.entityId, agent.agentId)),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(outsider.listDiscussionAgents(project.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
});
