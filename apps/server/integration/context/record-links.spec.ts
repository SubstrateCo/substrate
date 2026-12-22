import { concurrently, rejected, result, tasks } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("record links require edit on the source and read on the target, filter backlinks, and preserve grants", async ({
  actors: { owner: sharedOwner, member: sharedMember, outsider },
  workspace,
  request: anonymous,
}) => {
  const [owner, member] = await workspace(sharedOwner, sharedMember);
  const [source, target, foreign] = await Promise.all([
    tasks.create(owner, { action: "createProject", name: "Link source" }),
    tasks.create(owner, { action: "createProject", name: "Secret target" }),
    tasks.create(outsider, { action: "createProject", name: "Foreign target" }),
  ]);
  const { actors } = await result<{ actors: { entityId: string; name: string }[] }>(
    await tasks.project(owner, source),
  );
  const person = actors.find((actor) => actor.name === member.name);
  expect(person).toBeDefined();
  const data = {
    organizationId: owner.organizationId,
    entityId: source,
    otherEntityId: target,
  };
  const related = (actor: typeof owner, entityId: string) =>
    actor.request.get("/api/v1/context/related", {
      params: { organizationId: actor.organizationId, entityId, group: "links" },
    });
  const list = async (actor: typeof owner, entityId = source) =>
    (await result<{ links: { items: unknown[] } }>(await related(actor, entityId))).links.items;
  const write = (actor: typeof owner, origin = appOrigin) =>
    actor.request.post("/api/v1/context/record-links", { headers: { origin }, data });
  await concurrently(
    async () =>
      expect(
        (
          await anonymous.post("/api/v1/context/record-links", {
            headers: { origin: appOrigin },
            data,
          })
        ).status(),
      ).toBe(401),
    async () => rejected(await write(member), ["Secret target"]),
  );
  await result(
    await tasks.write(owner, {
      action: "share",
      projectEntityId: source,
      actorEntityId: person!.entityId,
      level: "edit",
    }),
  );
  await rejected(await write(member), ["Secret target"]);
  await result(await write(owner));
  expect(await list(member)).toEqual([]);
  await rejected(
    await member.request.delete("/api/v1/context/record-links", {
      headers: { origin: appOrigin },
      data,
    }),
    ["Secret target"],
  );
  expect(await list(owner)).toHaveLength(1);
  await result(
    await tasks.write(owner, {
      action: "share",
      projectEntityId: target,
      actorEntityId: person!.entityId,
      level: "view",
    }),
  );
  await concurrently(
    async () =>
      expect(await list(member)).toMatchObject([
        { entityId: target, title: "Secret target", relation: "related_to" },
      ]),
    async () => expect(await list(member, target)).toMatchObject([{ entityId: source }]),
    async () =>
      rejected(
        await member.request.post("/api/v1/context/record-links", {
          headers: { origin: appOrigin },
          data: { ...data, entityId: target, otherEntityId: source },
        }),
      ),
    async () =>
      rejected(
        await owner.request.post("/api/v1/context/record-links", {
          headers: { origin: appOrigin },
          data: { ...data, otherEntityId: foreign },
        }),
        ["Foreign target"],
      ),
  );
  await result(
    await member.request.delete("/api/v1/context/record-links", {
      headers: { origin: appOrigin },
      data,
    }),
  );
  expect(await list(owner)).toEqual([]);
  await result(
    await tasks.write(owner, {
      action: "revoke",
      projectEntityId: target,
      actorEntityId: person!.entityId,
    }),
  );
  await rejected(await related(member, target), ["Secret target"]);
});
