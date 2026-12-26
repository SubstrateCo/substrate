import { concurrently } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("/api/v1 organization cleanup does not grant private project access", async ({
  actors: { owner, member, outsider },
  request,
}) => {
  const params = { organizationId: owner.organizationId };
  const created = await member.request.post("/api/v1/tasks/mutations", {
    headers: { origin: appOrigin },
    data: {
      ...params,
      action: "createProject",
      name: `Private ${crypto.randomUUID()}`,
      description: "Private details",
    },
  });
  expect(created.ok()).toBe(true);
  const entityId = (await created.json()).data.id;
  const resourcePath = "/api/v1/organizations/resources";
  const readProject = () =>
    owner.request.get("/api/v1/tasks/project", {
      params: { ...params, projectEntityId: entityId },
    });
  expect((await readProject()).status()).toBe(404);
  const listed = await owner.request.get(resourcePath, { params });
  expect(listed.status()).toBe(200);
  const row = (await listed.json()).data.find(
    (item: { entityId: string }) => item.entityId === entityId,
  );
  expect(row).toEqual({
    entityId,
    type: "project",
    name: expect.stringContaining("Private"),
    archived: false,
  });
  const data = { ...params, entityId, type: "project", action: "archive" };
  await concurrently(
    async () => expect((await member.request.get(resourcePath, { params })).status()).toBe(404),
    async () => expect((await outsider.request.get(resourcePath, { params })).status()).toBe(403),
    async () => expect((await request.get(resourcePath, { params })).status()).toBe(401),
    async () =>
      expect(
        (
          await member.request.post(resourcePath, { headers: { origin: appOrigin }, data })
        ).status(),
      ).toBe(404),
  );
  expect(
    (await owner.request.post(resourcePath, { headers: { origin: appOrigin }, data })).status(),
  ).toBe(200);
  expect((await readProject()).status()).toBe(404);
  const archived = await member.request.get("/api/v1/tasks/project", {
    params: { ...params, projectEntityId: entityId },
  });
  expect((await archived.json()).data.project.archivedAt).not.toBeNull();
  expect(
    (
      await owner.request.post(resourcePath, {
        headers: { origin: appOrigin },
        data: { ...data, action: "delete" },
      })
    ).status(),
  ).toBe(200);
  expect(
    (
      await member.request.get("/api/v1/tasks/project", {
        params: { ...params, projectEntityId: entityId },
      })
    ).status(),
  ).toBe(404);
});
