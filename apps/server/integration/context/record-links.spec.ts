import { rejected, result, tasks } from "../test-support/api";
import { createCrm, readCrm, writeCrm } from "../test-support/crm";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("record links require edit on the source and read on the target, filter backlinks, and preserve grants", async ({
  actors: { owner: sharedOwner, member: sharedMember, outsider },
  workspace,
  request: anonymous,
}) => {
  const [owner, member] = await workspace(sharedOwner, sharedMember);
  // Deals are shared through grants; companies and contacts are workspace-wide.
  const buyer = await createCrm(owner, { action: "createContact", displayName: "Link buyer" });
  const stages = await result<{ id: string }[]>(await readCrm(owner, "pipeline"));
  const deal = (title: string) =>
    createCrm(owner, {
      action: "createDeal",
      title,
      contactEntityIds: [buyer.entityId],
      stageId: stages[0]!.id,
    });
  const source = await deal("Link source");
  const target = await deal("Secret target");
  const foreign = await createCrm(outsider, { action: "createCompany", name: "Foreign target" });
  const people = await result<{ entityId: string; userId: string }[]>(
    await owner.request.get("/api/v1/crm/people", {
      params: { organizationId: owner.organizationId },
    }),
  );
  const session: { user: { id: string } } = await (
    await member.request.get("/api/auth/get-session")
  ).json();
  const person = people.find((row) => row.userId === session.user.id);
  expect(person).toBeDefined();
  const data = {
    organizationId: owner.organizationId,
    entityId: source.entityId,
    otherEntityId: target.entityId,
  };
  const related = (actor: typeof owner, entityId: string) =>
    actor.request.get("/api/v1/context/related", {
      params: { organizationId: actor.organizationId, entityId, group: "links" },
    });
  const list = async (actor: typeof owner, entityId = source.entityId) =>
    (await result<{ links: { items: unknown[] } }>(await related(actor, entityId))).links.items;
  const write = (actor: typeof owner, origin = appOrigin) =>
    actor.request.post("/api/v1/context/record-links", { headers: { origin }, data });
  expect(
    (
      await anonymous.post("/api/v1/context/record-links", {
        headers: { origin: appOrigin },
        data,
      })
    ).status(),
  ).toBe(401);
  expect(
    (
      await anonymous.delete("/api/v1/context/record-links", {
        headers: { origin: appOrigin },
        data,
      })
    ).status(),
  ).toBe(401);
  expect(
    (
      await anonymous.get("/api/v1/context/related", { params: { ...data, group: "links" } })
    ).status(),
  ).toBe(401);
  expect((await write(owner, "https://untrusted.example.test")).status()).toBe(403);
  expect(
    (
      await owner.request.delete("/api/v1/context/record-links", {
        headers: { origin: "https://untrusted.example.test" },
        data,
      })
    ).status(),
  ).toBe(403);
  await rejected(await write(member), ["Secret target"]);
  await result(
    await writeCrm(owner, {
      action: "share",
      entityId: source.entityId,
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
    await writeCrm(owner, {
      action: "share",
      entityId: target.entityId,
      actorEntityId: person!.entityId,
      level: "view",
    }),
  );
  expect(await list(member)).toMatchObject([
    { entityId: target.entityId, title: "Secret target", relation: "related_to" },
  ]);
  expect(await list(member, target.entityId)).toMatchObject([{ entityId: source.entityId }]);
  await rejected(
    await member.request.post("/api/v1/context/record-links", {
      headers: { origin: appOrigin },
      data: { ...data, entityId: target.entityId, otherEntityId: source.entityId },
    }),
  );
  await rejected(
    await member.request.delete("/api/v1/context/record-links", {
      headers: { origin: appOrigin },
      data: { ...data, entityId: target.entityId, otherEntityId: source.entityId },
    }),
  );
  await rejected(
    await owner.request.post("/api/v1/context/record-links", {
      headers: { origin: appOrigin },
      data: { ...data, otherEntityId: foreign.entityId },
    }),
    ["Foreign target"],
  );
  await rejected(
    await owner.request.delete("/api/v1/context/record-links", {
      headers: { origin: appOrigin },
      data: { ...data, otherEntityId: foreign.entityId },
    }),
    ["Foreign target"],
  );
  await result(
    await member.request.delete("/api/v1/context/record-links", {
      headers: { origin: appOrigin },
      data,
    }),
  );
  expect(await list(owner)).toEqual([]);
  await result(
    await writeCrm(owner, {
      action: "revoke",
      entityId: target.entityId,
      actorEntityId: person!.entityId,
    }),
  );
  await rejected(await related(member, target.entityId), ["Secret target"]);
});

test("task context links use the same route as directory records and keep both backlinks", async ({
  actors: { owner },
}) => {
  const project = await tasks.create(owner, { action: "createProject", name: "Related delivery" });
  const task = await tasks.create(owner, {
    action: "createTask",
    projectEntityId: project,
    title: "Ship related work",
  });
  const company = await createCrm(owner, { action: "createCompany", name: "Related customer" });
  const data = {
    organizationId: owner.organizationId,
    entityId: task,
    otherEntityId: company.entityId,
  };
  await result(
    await owner.request.post("/api/v1/context/record-links", {
      headers: { origin: appOrigin },
      data,
    }),
  );
  const links = async (entityId: string) =>
    (
      await result<{ links: { items: { entityId: string }[] } }>(
        await owner.request.get("/api/v1/context/related", {
          params: { organizationId: owner.organizationId, entityId, group: "links" },
        }),
      )
    ).links.items;
  expect(await links(task)).toMatchObject([{ entityId: company.entityId }]);
  expect(await links(company.entityId)).toMatchObject([{ entityId: task }]);
  await result(
    await owner.request.delete("/api/v1/context/record-links", {
      headers: { origin: appOrigin },
      data: { ...data, entityId: company.entityId, otherEntityId: task },
    }),
  );
  expect(await links(task)).toEqual([]);
  expect(await links(company.entityId)).toEqual([]);
});
