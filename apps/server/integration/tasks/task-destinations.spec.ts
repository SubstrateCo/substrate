import type { ReadWriteLevel } from "@substrate/contracts/access/levels";

import { rejected, result, tasks, type WorkspaceClient } from "../test-support/api";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("follow-up destinations and Focus completion require current project edit access", async ({
  actors,
  workspace,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const params = { organizationId: owner.organizationId };
  const destinations = (actor: WorkspaceClient) =>
    actor.request.get("/api/v1/tasks/task-destinations", { params });
  const focus = async () =>
    (
      await result<{ work: { entityId: string; completion: unknown }[] }>(
        await member.request.get("/api/v1/attention/focus", { params }),
      )
    ).work;
  const name = "Private plan";
  const projectEntityId = await tasks.create(owner, { action: "createProject", name });
  expect(await result(await destinations(member))).toEqual([]);
  await rejected(await destinations(actors.outsider), [name, projectEntityId]);
  const project = await result<{ actors: { entityId: string; name: string }[] }>(
    await tasks.project(owner, projectEntityId),
  );
  const actorEntityId = project.actors.find((actor) => actor.name === member.name)!.entityId;
  const share = (level: ReadWriteLevel) =>
    tasks.write(owner, { action: "share", projectEntityId, actorEntityId, level });
  await result(await share("edit"));
  expect(await result(await destinations(member))).toEqual([{ entityId: projectEntityId, name }]);
  const taskEntityId = await tasks.create(owner, {
    action: "createTask",
    projectEntityId,
    title: "Due",
    assigneeActorEntityId: actorEntityId,
    dueDate: "2020-01-01",
  });
  expect(await focus()).toMatchObject([
    { entityId: taskEntityId, completion: { status: "completed" } },
  ]);
  await result(await share("view"));
  expect(await result(await destinations(member))).toEqual([]);
  expect(await focus()).toMatchObject([{ entityId: taskEntityId, completion: null }]);
  await rejected(
    await tasks.write(member, {
      action: "updateTask",
      projectEntityId,
      taskEntityId,
      status: "completed",
    }),
  );
});
