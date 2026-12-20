import { result } from "../test-support/api";
import { createCrm, readCrm, writeCrm } from "../test-support/crm";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("company contracts and member edits survive disabling Tables and CRM without exposing private deals", async ({
  actors: { owner: sharedOwner, member: sharedMember },
  workspace,
}) => {
  const [owner, member] = await workspace(sharedOwner, sharedMember);
  const fields = {
    name: "Core company",
    website: "https://company.example.test",
    domain: "company.example.test",
    summary: "Original summary",
  };
  const company = await result<{ entityId: string }>(
    await writeCrm(owner, { action: "createCompany", ...fields }),
  );
  const expected = {
    ...fields,
    entityId: company.entityId,
    entityType: "company",
    organizationId: owner.organizationId,
    archivedAt: null,
  };
  // Exact equality catches internal field storage or definition metadata leaking into HTTP.
  expect(company).toEqual(expected);
  const stages = await result<{ id: string }[]>(await readCrm(owner, "pipeline"));
  const deal = await createCrm(owner, {
    action: "createDeal",
    title: "Private company deal",
    companyEntityId: company.entityId,
    stageId: stages[0]!.id,
  });
  const detail = (actor: typeof owner) =>
    readCrm(actor, "company", { entityId: company.entityId }).then(
      result<{ company: typeof expected; deals: { entityId: string }[] }>,
    );
  expect((await detail(owner)).deals.map((row) => row.entityId)).toEqual([deal.entityId]);
  expect((await detail(member)).deals).toEqual([]);

  await result(
    await owner.request.patch("/api/v1/organizations/apps", {
      headers: { origin: appOrigin },
      data: {
        organizationId: owner.organizationId,
        enabledApps: ["messages", "contacts", "interactions", "agents", "files"],
      },
    }),
  );
  const updated = { ...fields, name: "Renamed core company", summary: "Member edit" };
  expect(
    await result(
      await writeCrm(member, {
        action: "updateCompany",
        entityId: company.entityId,
        ...updated,
      }),
    ),
  ).toEqual({ ...expected, ...updated });
  const read = await detail(member);
  expect(Object.keys(read).sort()).toEqual(["company", "contacts", "deals", "level"]);
  expect(read.company).toEqual({ ...expected, ...updated });
  expect(read.deals).toEqual([]);
  // Even a reader with the deal grant cannot see it through a core record while CRM is off.
  expect((await detail(owner)).deals).toEqual([]);
  expect(await result(await readCrm(member, "companies", { search: updated.name }))).toEqual([
    {
      entityId: company.entityId,
      name: updated.name,
      domain: fields.domain,
      archivedAt: null,
    },
  ]);
});
