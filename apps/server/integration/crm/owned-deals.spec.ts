import { result } from "../test-support/api";
import { createCrm, readCrm } from "../test-support/crm";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("owned deals derive the owner from the caller and stay in the caller's workspace", async ({
  actors,
  workspace,
  request,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const stages = await result<{ id: string }[]>(await readCrm(owner, "pipeline"));
  const company = await createCrm(owner, { action: "createCompany", name: "Northwind" });
  const deal = await createCrm(owner, {
    action: "createDeal",
    title: "Renewal",
    companyEntityId: company.entityId,
    stageId: stages[0]!.id,
  });
  const params = { organizationId: owner.organizationId };
  expect(
    await result(await owner.request.get("/api/v1/crm/owned-deals", { params })),
  ).toMatchObject({ items: [{ entityId: deal.entityId, title: "Renewal" }], hasMore: false });
  expect(await result(await member.request.get("/api/v1/crm/owned-deals", { params }))).toEqual({
    items: [],
    hasMore: false,
  });
  expect((await request.get("/api/v1/crm/owned-deals", { params })).status()).toBe(401);
  expect((await actors.outsider.request.get("/api/v1/crm/owned-deals", { params })).status()).toBe(
    403,
  );
});
