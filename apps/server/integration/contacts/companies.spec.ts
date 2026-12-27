import { concurrently, rejected, result } from "../test-support/api";
import {
  createContactRecord,
  readContactRecord,
  writeContactRecord,
} from "../test-support/contacts";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("companies are shared with the workspace, and mutations need a trusted origin", async ({
  actors: { owner: sharedOwner, member: sharedMember, outsider },
  workspace,
  request: anonymous,
}) => {
  const [owner, member] = await workspace(sharedOwner, sharedMember);
  const name = "Confidential acquisition company";
  const account = await createContactRecord(owner, { action: "createCompany", name });
  await concurrently(
    async () =>
      expect(
        (
          await writeContactRecord(
            owner,
            { action: "createCompany", name },
            "https://untrusted.example.test",
          )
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
        await result(await readContactRecord(member, "company", { entityId: account.entityId })),
      ).toMatchObject({ company: { entityId: account.entityId, name } }),
  );
  // The rejected creation above left the company list with one match.
  expect(
    await result(await readContactRecord(member, "companies", { search: name })),
  ).toMatchObject([{ entityId: account.entityId }]);
  await result(
    await writeContactRecord(member, {
      action: "updateCompany",
      entityId: account.entityId,
      name: "Renamed",
    }),
  );
  await concurrently(
    async () =>
      rejected(await readContactRecord(outsider, "company", { entityId: account.entityId }), [
        name,
        "Renamed",
      ]),
    async () =>
      expect(
        await result(await readContactRecord(outsider, "companies", { search: "Renamed" })),
      ).toEqual([]),
    async () =>
      rejected(
        await outsider.request.get("/api/v1/contacts/company", {
          params: { organizationId: owner.organizationId, entityId: account.entityId },
        }),
        ["Renamed"],
      ),
  );
});

test("Company creation retries return one record and reject changed request input", async ({
  actors: { owner: sharedOwner },
  workspace,
}) => {
  const [owner] = await workspace(sharedOwner);
  const companyInput = {
    action: "createCompany" as const,
    requestId: crypto.randomUUID(),
    name: "Retry-safe customer",
  };
  const account = await createContactRecord(owner, companyInput);
  expect((await createContactRecord(owner, companyInput)).entityId).toBe(account.entityId);
  expect(
    (await writeContactRecord(owner, { ...companyInput, name: "Different customer" })).status(),
  ).toBe(409);
  expect(await result(await readContactRecord(owner, "companies"))).toMatchObject([
    { entityId: account.entityId },
  ]);
});
