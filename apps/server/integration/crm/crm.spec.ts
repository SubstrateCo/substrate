import { concurrently, rejected, result } from "../test-support/api";
import { createCrm, readCrm, writeCrm } from "../test-support/crm";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("companies are shared with the workspace, deals keep record access, and mutations need a trusted origin", async ({
  actors: { owner: sharedOwner, member: sharedMember, outsider },
  workspace,
  request: anonymous,
}) => {
  const [owner, member] = await workspace(sharedOwner, sharedMember);
  const name = "Confidential acquisition company";
  const [account, stages] = await Promise.all([
    createCrm(owner, { action: "createCompany", name }),
    readCrm(owner, "pipeline").then(result<{ id: string }[]>),
  ]);
  await concurrently(
    async () =>
      expect(
        (
          await writeCrm(owner, { action: "createCompany", name }, "https://untrusted.example.test")
        ).status(),
      ).toBe(403),
    async () =>
      expect(
        (
          await anonymous.get("/api/v1/contacts/company", {
            params: { organizationId: owner.organizationId, entityId: account.entityId },
          })
        ).status(),
      ).toBe(401),
    async () =>
      expect(
        await result(await readCrm(member, "company", { entityId: account.entityId })),
      ).toMatchObject({ company: { entityId: account.entityId, name } }),
  );
  // The rejected creation above left the company list with one match.
  expect(await result(await readCrm(member, "companies", { search: name }))).toMatchObject([
    { entityId: account.entityId },
  ]);
  await result(
    await writeCrm(member, {
      action: "updateCompany",
      entityId: account.entityId,
      name: "Renamed",
    }),
  );
  await concurrently(
    async () =>
      rejected(await readCrm(outsider, "company", { entityId: account.entityId }), [name]),
    async () =>
      expect(await result(await readCrm(outsider, "companies", { search: "Renamed" }))).toEqual([]),
    async () =>
      rejected(
        await outsider.request.get("/api/v1/contacts/company", {
          params: { organizationId: owner.organizationId, entityId: account.entityId },
        }),
        ["Renamed"],
      ),
  );
  const dealTitle = "Confidential acquisition deal";
  const deal = await createCrm(owner, {
    action: "createDeal",
    title: dealTitle,
    companyEntityId: account.entityId,
    stageId: stages[0]!.id,
  });
  await concurrently(
    ...[member, outsider].flatMap((actor) => [
      async () => rejected(await readCrm(actor, "deal", { entityId: deal.entityId }), [dealTitle]),
      async () =>
        expect(await result(await readCrm(actor, "deals", { search: dealTitle }))).toEqual([]),
    ]),
  );
});

test("CRM rejects foreign customer links and stale deal transitions without changing the deal", async ({
  actors: { owner: sharedOwner, outsider },
  workspace,
}) => {
  const [owner] = await workspace(sharedOwner);
  const [account, contact, foreignAccount, stages] = await Promise.all([
    createCrm(owner, { action: "createCompany", name: "Northstar Labs" }),
    createCrm(owner, { action: "createContact", displayName: "Jordan Lee" }),
    createCrm(outsider, { action: "createCompany", name: "Private foreign customer" }),
    readCrm(owner, "pipeline").then(result<{ id: string; name: string }[]>),
  ]);
  expect(stages.length).toBeGreaterThanOrEqual(2);
  const dealInput = {
    action: "createDeal" as const,
    title: "Northstar rollout",
    companyEntityId: account.entityId,
    contactEntityIds: [contact.entityId],
    primaryContactEntityId: contact.entityId,
    stageId: stages[0]!.id,
    amount: "48000",
    currency: "USD",
  };
  await rejected(
    await writeCrm(owner, { ...dealInput, companyEntityId: foreignAccount.entityId }),
    ["Private foreign customer"],
  );
  const deal = await createCrm(owner, dealInput);
  const transition = {
    action: "transitionDeal" as const,
    entityId: deal.entityId,
    expectedVersion: 1,
    requestId: crypto.randomUUID(),
    stageId: stages[1]!.id,
    outcome: "open" as const,
  };
  await result(await writeCrm(owner, transition));
  expect((await writeCrm(owner, { ...transition, requestId: crypto.randomUUID() })).status()).toBe(
    409,
  );
  expect(await result(await readCrm(owner, "deal", { entityId: deal.entityId }))).toMatchObject({
    deal: { entityId: deal.entityId, version: 2, stageId: stages[1]!.id, outcome: "open" },
    company: { entityId: account.entityId },
    contacts: [{ contact: { entityId: contact.entityId }, isPrimary: true }],
  });
});

test("CRM currency defaults require organization management and do not rewrite existing deals", async ({
  actors: { owner: sharedOwner, member: sharedMember, outsider },
  workspace,
}) => {
  const [owner, member] = await workspace(sharedOwner, sharedMember);
  const [settings, account, stages] = await Promise.all([
    readCrm(owner, "settings").then(result),
    createCrm(owner, {
      action: "createCompany",
      name: "Existing USD customer",
    }),
    readCrm(owner, "pipeline").then(result<{ id: string }[]>),
  ]);
  expect(settings).toMatchObject({ defaultCurrency: null });
  const deal = await createCrm(owner, {
    action: "createDeal",
    title: "Existing USD contract",
    companyEntityId: account.entityId,
    stageId: stages[0]!.id,
    amount: "12500",
    currency: "USD",
  });
  await result(await writeCrm(owner, { action: "updateSettings", defaultCurrency: "EUR" }));
  const foreign = { ...outsider, organizationId: owner.organizationId };
  await concurrently(
    async () =>
      expect(
        (await writeCrm(member, { action: "updateSettings", defaultCurrency: "GBP" })).status(),
      ).toBe(404),
    async () =>
      rejected(await writeCrm(foreign, { action: "updateSettings", defaultCurrency: "GBP" })),
    async () => rejected(await readCrm(foreign, "settings")),
    async () =>
      expect(
        (await writeCrm(owner, { action: "updateSettings", defaultCurrency: "ZZZ" })).status(),
      ).toBe(400),
  );
  // Read after the rejected writes, so a write that slipped through would show here.
  await concurrently(
    async () =>
      expect(await result(await readCrm(member, "settings"))).toMatchObject({
        defaultCurrency: "EUR",
      }),
    async () =>
      expect(await result(await readCrm(owner, "deal", { entityId: deal.entityId }))).toMatchObject(
        {
          deal: { currency: "USD", version: 1 },
        },
      ),
    async () =>
      expect(await result(await readCrm(outsider, "settings"))).toMatchObject({
        defaultCurrency: null,
      }),
  );
  expect(await result(await readCrm(owner, "settings"))).toMatchObject({ defaultCurrency: "EUR" });
  await result(await writeCrm(owner, { action: "updateSettings", defaultCurrency: null }));
  expect(await result(await readCrm(owner, "settings"))).toMatchObject({ defaultCurrency: null });
});

test("Company and deal creation retries return one record and reject changed request input", async ({
  actors: { owner: sharedOwner },
  workspace,
}) => {
  const [owner] = await workspace(sharedOwner);
  const companyInput = {
    action: "createCompany" as const,
    requestId: crypto.randomUUID(),
    name: "Retry-safe customer",
  };
  const account = await createCrm(owner, companyInput);
  expect((await createCrm(owner, companyInput)).entityId).toBe(account.entityId);
  expect((await writeCrm(owner, { ...companyInput, name: "Different customer" })).status()).toBe(
    409,
  );
  expect(await result(await readCrm(owner, "companies"))).toMatchObject([
    { entityId: account.entityId },
  ]);

  const stages = await result<{ id: string }[]>(await readCrm(owner, "pipeline"));
  const dealInput = {
    action: "createDeal" as const,
    requestId: crypto.randomUUID(),
    title: "Retry-safe rollout",
    companyEntityId: account.entityId,
    stageId: stages[0]!.id,
  };
  const deal = await createCrm(owner, dealInput);
  expect((await createCrm(owner, dealInput)).entityId).toBe(deal.entityId);
  expect((await writeCrm(owner, { ...dealInput, title: "Different rollout" })).status()).toBe(409);
  expect(await result(await readCrm(owner, "deals"))).toMatchObject([{ entityId: deal.entityId }]);
});
