import { result, tasks } from "../test-support/api";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("task attention derives the assignee from the caller and validates workspace and date", async ({
  actors,
  workspace,
  request,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const projectEntityId = await tasks.create(owner, { action: "createProject", name: "Launch" });
  const project = await result<{ actors: { entityId: string; name: string }[] }>(
    await owner.request.get("/api/v1/tasks/project", {
      params: { organizationId: owner.organizationId, projectEntityId },
    }),
  );
  const self = project.actors.find((actor) => actor.name === owner.name)!;
  const taskEntityId = await tasks.create(owner, {
    action: "createTask",
    projectEntityId,
    title: "Review release",
    assigneeActorEntityId: self.entityId,
    dueDate: "2026-12-03",
  });
  const params = { organizationId: owner.organizationId, today: "2026-12-03" };
  const response = await owner.request.get("/api/v1/tasks/attention", { params });
  expect(await result(response)).toMatchObject({
    items: [{ entityId: taskEntityId }],
    hasMore: false,
  });
  expect(await result(await member.request.get("/api/v1/tasks/attention", { params }))).toEqual({
    items: [],
    hasMore: false,
  });
  expect((await request.get("/api/v1/tasks/attention", { params })).status()).toBe(401);
  expect((await actors.outsider.request.get("/api/v1/tasks/attention", { params })).status()).toBe(
    403,
  );
  expect(
    (
      await owner.request.get("/api/v1/tasks/attention", {
        params: { ...params, today: "2026-02-30" },
      })
    ).status(),
  ).toBe(400);
});
