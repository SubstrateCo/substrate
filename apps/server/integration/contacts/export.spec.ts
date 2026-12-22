import { concurrently } from "../test-support/api";
import { createContactRecord } from "../test-support/contacts";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("Contact CSV attachments exclude private bodies and enforce export and tenant boundaries", async ({
  actors: { owner: sharedOwner, member: sharedMember, outsider },
  workspace,
  request: anonymous,
}) => {
  const [owner, member] = await workspace(sharedOwner, sharedMember);
  const [account, contact, foreign] = await Promise.all([
    createContactRecord(owner, {
      action: "createCompany",
      name: 'CSV customer, "North"\nLabs',
      summary: "PRIVATE ACCOUNT BODY",
    }),
    createContactRecord(owner, {
      action: "createContact",
      displayName: "=HYPERLINK(A1)",
      notes: "PRIVATE CONTACT NOTES",
    }),
    createContactRecord(outsider, { action: "createCompany", name: "FOREIGN CUSTOMER" }),
  ]);
  const exports = [
    ["companies", account.entityId],
    ["contacts", contact.entityId],
  ];
  await concurrently(
    ...exports.map(([kind, id]) => async () => {
      const response = await owner.request.get("/api/v1/contacts/export", {
        params: { organizationId: owner.organizationId, kind: kind! },
      });
      expect(response.status()).toBe(200);
      expect(response.headers()["content-disposition"]).toBe(`attachment; filename="${kind}.csv"`);
      expect(response.headers()["cache-control"]).toBe("no-store");
      const csv = await response.text();
      expect(csv).toContain(id!);
      expect(csv).not.toContain("PRIVATE");
      expect(csv).not.toContain(foreign.entityId);
      expect(csv).not.toContain("FOREIGN CUSTOMER");
      if (kind === "contacts") expect(csv).toContain('"\'=HYPERLINK(A1)"');
    }),
    ...(
      [
        [anonymous, owner.organizationId, 401],
        [member.request, owner.organizationId, 403],
        [outsider.request, owner.organizationId, 403],
      ] as const
    ).map(([client, organizationId, status]) => async () => {
      const response = await client.get("/api/v1/contacts/export", {
        params: { organizationId, kind: "companies" },
      });
      expect(response.status()).toBe(status);
      expect(await response.text()).not.toContain(account.entityId);
    }),
  );
});

test("exports apply the active search filter to companies and contacts", async ({
  actors: { owner: sharedOwner },
  workspace,
}) => {
  const [owner] = await workspace(sharedOwner);
  const matchingAccount = await createContactRecord(owner, {
    action: "createCompany",
    name: "North export customer",
  });
  const hiddenAccount = await createContactRecord(owner, {
    action: "createCompany",
    name: "South customer",
  });
  const matchingContact = await createContactRecord(owner, {
    action: "createContact",
    displayName: "North export person",
  });
  const hiddenContact = await createContactRecord(owner, {
    action: "createContact",
    displayName: "South person",
  });
  for (const [kind, matching, hidden] of [
    ["companies", matchingAccount, hiddenAccount],
    ["contacts", matchingContact, hiddenContact],
  ] as const) {
    const response = await owner.request.get("/api/v1/contacts/export", {
      params: { organizationId: owner.organizationId, kind, search: " north export " },
    });
    expect(response.status()).toBe(200);
    const csv = await response.text();
    expect(csv).toContain(matching.entityId);
    expect(csv).not.toContain(hidden.entityId);
    expect(csv).not.toContain("South");
  }
});
