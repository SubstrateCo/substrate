import { rejected, result, tasks, type WorkspaceClient } from "../test-support/api";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("only a project owner with a current confirmation can revoke and clear assignments", async ({
  actors,
  workspace,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const projectEntityId = await tasks.create(owner, { action: "createProject", name: "Private" });
  const detail = () =>
    tasks.project(owner, projectEntityId).then(
      result<{
        actors: { name: string; entityId: string }[];
        tasks: { assigneeActorEntityId: string | null }[];
      }>,
    );
  const actorEntityId = (await detail()).actors.find(
    (actor) => actor.name === member.name,
  )!.entityId;
  const target = { projectEntityId, actorEntityId };
  await result(await tasks.write(owner, { action: "share", ...target, level: "edit" }));
  const assign = () =>
    tasks.create(owner, {
      action: "createTask",
      projectEntityId,
      title: "Private work",
      assigneeActorEntityId: actorEntityId,
    });
  await assign();
  const preview = (actor: WorkspaceClient) =>
    actor.request.get("/api/v1/tasks/project-revocation", {
      params: { ...target, organizationId: actor.organizationId },
    });
  await rejected(await preview(member));
  await rejected(await preview(actors.outsider));
  const review = () =>
    preview(owner).then(
      result<{ accessVersion: number; assignedTasks: number; archivedTasks: number }>,
    );
  const first = await review();
  expect(first).toMatchObject({ assignedTasks: 1, archivedTasks: 0, remainingLevel: null });
  const revoke = { action: "revoke", ...target } as const;
  await rejected(await tasks.write(owner, revoke));
  expect((await tasks.write(owner, { ...revoke, unassignTasks: true })).status()).toBe(400);
  const confirm = (actor: WorkspaceClient, expectedAccessVersion: number) =>
    tasks.write(actor, { ...revoke, expectedAccessVersion, unassignTasks: true });
  await rejected(await confirm(member, first.accessVersion));
  const taskEntityId = await assign();
  expect((await confirm(owner, first.accessVersion)).status()).toBe(409);
  await result(await tasks.project(member, projectEntityId));
  expect((await detail()).tasks.map((task) => task.assigneeActorEntityId)).toEqual([
    actorEntityId,
    actorEntityId,
  ]);
  const beforeArchive = await review();
  await result(await tasks.write(owner, { action: "archiveTask", projectEntityId, taskEntityId }));
  expect((await confirm(owner, beforeArchive.accessVersion)).status()).toBe(409);
  const plan = await review();
  expect(plan).toMatchObject({ assignedTasks: 2, archivedTasks: 1 });
  await result(
    await tasks.write(owner, {
      ...revoke,
      expectedAccessVersion: plan.accessVersion,
      unassignTasks: true,
      expectedArchivedTasks: plan.archivedTasks,
    }),
  );
  await rejected(await tasks.project(member, projectEntityId), ["Private work"]);
  expect((await detail()).tasks).toHaveLength(1);
  await result(await tasks.write(owner, { action: "restoreTask", projectEntityId, taskEntityId }));
  expect((await detail()).tasks.map((task) => task.assigneeActorEntityId)).toEqual([null, null]);
});
