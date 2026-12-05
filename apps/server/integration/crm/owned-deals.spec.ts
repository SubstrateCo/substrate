import { concurrently, result } from "../test-support/api";
import { createCrm, readCrm } from "../test-support/crm";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("owned deals derive the owner from the caller and stay in the caller's workspace", async ({
  actors,
  workspace,
  request,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const [stages, company] = await Promise.all([
    readCrm(owner, "pipeline").then(result<{ id: string }[]>),
    createCrm(owner, { action: "createCompany", name: "Northwind" }),
  ]);
  const deal = await createCrm(owner, {
    action: "createDeal",
    title: "Renewal",
    companyEntityId: company.entityId,
    stageId: stages[0]!.id,
  });
  const params = { organizationId: owner.organizationId };
  await concurrently(
    async () =>
      expect(
        await result(await owner.request.get("/api/v1/crm/owned-deals", { params })),
      ).toMatchObject({ items: [{ entityId: deal.entityId, title: "Renewal" }], hasMore: false }),
    async () =>
      expect(await result(await member.request.get("/api/v1/crm/owned-deals", { params }))).toEqual(
        {
          items: [],
          hasMore: false,
        },
      ),
    async () =>
      expect((await request.get("/api/v1/crm/owned-deals", { params })).status()).toBe(401),
    async () =>
      expect(
        (await actors.outsider.request.get("/api/v1/crm/owned-deals", { params })).status(),
      ).toBe(403),
  );
});
