import { scopeFixture } from "../../test-support";
import { exportCrm } from "./export";
import { expect, mock, test } from "bun:test";

test("contact and deal exports select named public fields, not private row data", async () => {
  const { scope } = fixture();
  const archivedAt = new Date("2026-11-01T12:00:00Z");
  scope.repositories = {
    ...scope.repositories,
    contacts: {
      ...scope.repositories.contacts,
      listContacts: async () => [
        {
          contact: {
            entityId: "contact",
            entityType: "contact",
            organizationId: "org",
            displayName: "Ada Lovelace",
            givenName: "Ada",
            middleName: null,
            familyName: "Lovelace",
            namePrefix: null,
            nameSuffix: null,
            nickname: null,
            notes: "PRIVATE SOURCE BODY",
            archivedAt,
          },
          archivedAt,
        },
      ],
    },
    crm: {
      ...scope.repositories.crm,
      listDeals: async () => [
        {
          entityId: "deal",
          entityType: "deal",
          organizationId: "org",
          title: "Launch",
          ownerActorEntityId: "owner",
          companyEntityId: null,
          stageId: "stage",
          outcome: "open",
          amount: "123.4500",
          currency: "USD",
          expectedCloseDate: "2026-12-01",
          archivedAt,
          closedAt: null,
          summary: "PRIVATE SOURCE BODY",
          lostReason: null,
          version: 1,
        },
      ],
    },
  };
  for (const [kind, expected] of [
    [
      "contacts",
      {
        entityId: "contact",
        displayName: "Ada Lovelace",
        givenName: "Ada",
        familyName: "Lovelace",
        archivedAt,
      },
    ],
    [
      "deals",
      {
        entityId: "deal",
        title: "Launch",
        companyEntityId: null,
        stageId: "stage",
        outcome: "open",
        amount: "123.4500",
        currency: "USD",
        expectedCloseDate: "2026-12-01",
        archivedAt,
      },
    ],
  ] as const) {
    const result = await exportCrm(scope, { organizationId: "org", kind, archived: "all" });
    if (!result.success) throw new Error("Expected an export stream");
    expect(await Array.fromAsync(result.data.records)).toEqual([expected]);
  }
});

function account(entityId: string, name = "Customer") {
  return {
    entityId,
    organizationId: "org",
    entityType: "company" as const,
    name,
    website: null,
    domain: null,
    summary: "PRIVATE SOURCE BODY",
    archivedAt: null,
  };
}

function fixture() {
  const scope = scopeFixture();
  const listCompanies = mock(
    async (_options: { limit?: number; afterEntityId?: string; search?: string }) => [
      account(crypto.randomUUID()),
    ],
  );
  scope.repositories = {
    ...scope.repositories,
    companies: { ...scope.repositories.companies, listCompanies },
    crm: { ...scope.repositories.crm, requireExportAccess: async () => {} },
  };
  return { scope, listCompanies };
}

test("export startup reads only the first page and consumption reads the remaining records", async () => {
  const { scope, listCompanies } = fixture();
  const rows = Array.from({ length: 101 }, (_, i) => account(String(i)));
  listCompanies.mockResolvedValueOnce(rows.slice(0, 100)).mockResolvedValueOnce(rows.slice(100));
  const result = await exportCrm(scope, {
    organizationId: "org",
    kind: "companies",
    archived: "all",
  });
  if (!result.success) throw new Error("Expected an export stream");
  expect(listCompanies).toHaveBeenCalledTimes(1);
  expect((await Array.fromAsync(result.data.records)).map((row) => row.entityId)).toEqual(
    rows.map((row) => row.entityId),
  );
  expect(listCompanies).toHaveBeenCalledTimes(2);
});
