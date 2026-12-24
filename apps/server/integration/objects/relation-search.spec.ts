import { rejected, result, tasks } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("People search returns workspace human actor IDs and rejects foreign sessions", async ({
  actors: { owner, member, outsider },
  request,
}) => {
  const path = "/api/v1/objects/relation-people";
  const params = { organizationId: owner.organizationId, query: member.name, limit: 20 };
  const { actorId } = await result<{ actorId: string }>(
    await member.request.get("/api/v1/organizations/current", {
      params: { organizationId: member.organizationId },
    }),
  );
  expect(await result(await owner.request.get(path, { params }))).toEqual([
    { entityId: actorId, title: member.name },
  ]);
  expect(
    await result(await member.request.get(path, { params: { ...params, query: outsider.name } })),
  ).toEqual([]);
  expect(
    await result(await member.request.get(path, { params: { ...params, query: "", limit: 1 } })),
  ).toHaveLength(1);
  await rejected(await outsider.request.get(path, { params }), [actorId, member.email]);
  expect((await request.get(path, { params })).status()).toBe(401);
  expect((await owner.request.get(path, { params: { ...params, limit: 0 } })).status()).toBe(400);
});

test("relation search follows target grants, workspace and object type", async ({
  actors: { owner, member, outsider },
}) => {
  const query = `Candidate ${crypto.randomUUID()}`;
  const [projectEntityId, foreign, actor] = await Promise.all([
    tasks.create(owner, { action: "createProject", name: query }),
    tasks.create(outsider, { action: "createProject", name: query }),
    member.request
      .get("/api/v1/organizations/current", { params: { organizationId: member.organizationId } })
      .then(result<{ actorId: string }>),
  ]);
  await tasks.create(owner, { action: "createTask", projectEntityId, title: query });
  const search = (viewer: typeof member) =>
    viewer.request.post("/api/v1/context/search", {
      headers: { origin: appOrigin },
      data: { organizationId: owner.organizationId, kind: "project", query },
    });
  const candidates = async () =>
    result<{ id: string; kind: string; title: string }[]>(await search(member));
  expect(await candidates()).toEqual([]);
  await rejected(await search(outsider), [projectEntityId, query]);
  const grant = { projectEntityId, actorEntityId: actor.actorId };
  await result(await tasks.write(owner, { action: "share", ...grant, level: "view" }));
  const visible = await candidates();
  expect(visible).toMatchObject([{ id: projectEntityId, kind: "project", title: query }]);
  expect(JSON.stringify(visible)).not.toContain(foreign);
  await result(await tasks.write(owner, { action: "revoke", ...grant }));
  expect(await candidates()).toEqual([]);
});
