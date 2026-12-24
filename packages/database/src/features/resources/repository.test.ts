import { realtimeKeys } from "@substrate/contracts/realtime";

import { commit } from "../../core/effects";
import { member } from "../../core/organizations/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../errors";
import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { resourceRepository } from "./repository";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const resources = (actorEntityId = f.alice, organizationId = f.orgA) =>
  resourceRepository(new RepositoryContext(f.db, { organizationId, actorEntityId }));

test("resource management returns only root metadata and preserves the project archive-first rule", async () => {
  const bob = f.forActor(f.bob);
  const project = await bob.projects.create({
    name: "Private project",
    description: "Secret description",
  });
  await bob.tasks.create({ projectEntityId: project.entityId, title: "Secret task" });
  const admin = resources();
  expect(await rejection(f.forActor(f.alice).projects.getDetail(project.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await admin.list()).toEqual([
    { entityId: project.entityId, type: "project", name: "Private project", archived: false },
  ]);
  const input = { organizationId: f.orgA, entityId: project.entityId, type: "project" as const };
  expect(await rejection(admin.manage({ ...input, action: "delete" }))).toBeInstanceOf(
    ValidationError,
  );
  await admin.manage({ ...input, action: "archive" });
  expect(await rejection(f.forActor(f.alice).projects.getDetail(project.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect((await bob.projects.get(project.entityId)).archivedAt).not.toBeNull();
  await admin.manage({ ...input, action: "restore" });
  expect((await bob.projects.get(project.entityId)).archivedAt).toBeNull();
  await admin.manage({ ...input, action: "archive" });
  await admin.manage({ ...input, action: "delete" });
  expect(await admin.list()).toEqual([]);
  expect(await rejection(bob.projects.get(project.entityId))).toBeInstanceOf(AccessDeniedError);
});

test("cleanup hints the resource's readers and the admins, not every member", async () => {
  const bob = f.forActor(f.bob);
  const project = await bob.projects.create({ name: "Private project" });
  const { hints } = await commit(f.db, (tx) =>
    resourceRepository(
      new RepositoryContext(tx, { organizationId: f.orgA, actorEntityId: f.alice }),
    ).manage({
      organizationId: f.orgA,
      entityId: project.entityId,
      type: "project",
      action: "archive",
    }),
  );
  const access = hints.filter((hint) => hint.domain === "access");
  expect(access).toHaveLength(2);
  expect(access).toEqual(
    expect.arrayContaining([
      { audience: realtimeKeys.actor(f.orgA, f.bob), domain: "access" },
      { audience: realtimeKeys.actor(f.orgA, f.alice), domain: "access" },
    ]),
  );
  expect(hints.some((hint) => hint.audience[0] === "organization")).toBe(false);
});

test("cleanup checks live human admin authority, organization, root and type", async () => {
  const bob = f.forActor(f.bob);
  const project = await bob.projects.create({ name: "Private" });
  const task = await bob.tasks.create({ projectEntityId: project.entityId, title: "Child" });
  const input = {
    organizationId: f.orgA,
    entityId: project.entityId,
    type: "project" as const,
    action: "archive" as const,
  };
  expect(await rejection(resources(f.bob).list())).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(resources(f.bob).manage(input))).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(resources(f.outsider, f.orgB).manage({ ...input, organizationId: f.orgB })),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(resources().manage({ ...input, entityId: task.entityId }))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(resources().manage({ ...input, type: "channel" }))).toBeInstanceOf(
    AccessDeniedError,
  );
  const agent = await ownedAgent(f);
  expect(await rejection(resources(agent.actorId).list())).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(resources(agent.actorId).manage(input))).toBeInstanceOf(AccessDeniedError);
  await f.db.update(member).set({ role: "member" }).where(eq(member.userId, "alice"));
  expect(await rejection(resources().manage(input))).toBeInstanceOf(AccessDeniedError);
});
