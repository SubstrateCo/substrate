import { concurrently, result, tasks } from "../test-support/api";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("assigned tasks and task attention derive the assignee from the caller and stay in the caller's workspace", async ({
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

  await test.step("assigned tasks", async () => {
    const params = { organizationId: owner.organizationId };
    await concurrently(
      async () =>
        expect(
          await result(await owner.request.get("/api/v1/tasks/assigned", { params })),
        ).toMatchObject({
          items: [{ entityId: taskEntityId, projectName: "Launch" }],
          hasMore: false,
        }),
      async () =>
        expect(
          await result(await member.request.get("/api/v1/tasks/assigned", { params })),
        ).toEqual({
          items: [],
          hasMore: false,
        }),
      async () =>
        expect((await request.get("/api/v1/tasks/assigned", { params })).status()).toBe(401),
      async () =>
        expect(
          (await actors.outsider.request.get("/api/v1/tasks/assigned", { params })).status(),
        ).toBe(403),
    );
  });

  await test.step("task attention validates workspace and date", async () => {
    const params = { organizationId: owner.organizationId, today: "2026-12-03" };
    await concurrently(
      async () =>
        expect(
          await result(await owner.request.get("/api/v1/tasks/attention", { params })),
        ).toMatchObject({
          items: [{ entityId: taskEntityId }],
          hasMore: false,
        }),
      async () =>
        expect(
          await result(await member.request.get("/api/v1/tasks/attention", { params })),
        ).toEqual({
          items: [],
          hasMore: false,
        }),
      async () =>
        expect((await request.get("/api/v1/tasks/attention", { params })).status()).toBe(401),
      async () =>
        expect(
          (await actors.outsider.request.get("/api/v1/tasks/attention", { params })).status(),
        ).toBe(403),
      async () =>
        expect(
          (
            await owner.request.get("/api/v1/tasks/attention", {
              params: { ...params, today: "2026-02-30" },
            })
          ).status(),
        ).toBe(400),
    );
  });
});
