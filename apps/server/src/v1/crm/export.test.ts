import { AccessDeniedError, AppDisabledError, PermissionRequiredError } from "@substrate/database";

import { createTestScopes, scopeFixture } from "../../test-support";
import { createContactsExportRoutes } from "../contacts/export-routes";
import { createContactsService } from "../contacts/service";
import { exportCrm } from "./export";
import { expect, mock, test } from "bun:test";

const service = createContactsService({ publish: async (committed) => committed.result });

test("JSON exports use the same safe fields without changing formula-like names", async () => {
  const { scope, listCompanies } = fixture();
  listCompanies.mockResolvedValue([account("customer", "=North")]);
  const app = createContactsExportRoutes(
    service,
    createTestScopes({ repositories: { forSession: async () => scope.repositories } }),
  );
  const response = await app.request("/export?organizationId=org&kind=companies&format=json");
  expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
  expect(response.headers.get("content-disposition")).toBe('attachment; filename="companies.json"');
  expect(await response.json()).toEqual([
    { entityId: "customer", name: "=North", website: null, domain: null, archivedAt: null },
  ]);
});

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
          stageEnteredAt: archivedAt,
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

function fixture(admin = true) {
  const scope = scopeFixture();
  const listCompanies = mock(
    async (_options: { limit?: number; afterEntityId?: string; search?: string }) => [
      account(crypto.randomUUID()),
    ],
  );
  const requireExportAccess = async () => {
    if (!admin)
      throw new PermissionRequiredError("Organization owner or admin access is required.");
  };
  scope.repositories = {
    ...scope.repositories,
    companies: { ...scope.repositories.companies, listCompanies },
    crm: { ...scope.repositories.crm, requireExportAccess },
  };
  return { scope, listCompanies };
}

test("a denied export fails with 403 before reading records", async () => {
  const { scope, listCompanies } = fixture(false);
  const app = createContactsExportRoutes(
    service,
    createTestScopes({ repositories: { forSession: async () => scope.repositories } }),
  );
  const response = await app.request("/export?organizationId=org&kind=companies");
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ success: false, error: { code: "FORBIDDEN" } });
  expect(listCompanies).not.toHaveBeenCalled();
});

test("search exports matching rows beyond 1,000 records and rejects searches above 200 characters", async () => {
  const { scope, listCompanies } = fixture();
  const matching = Array.from({ length: 1101 }, (_, i) =>
    account(String(i).padStart(6, "0"), `North customer ${i}`),
  );
  const hidden = account("999999", "South customer");
  listCompanies.mockImplementation(async ({ limit = 100, afterEntityId, search }) =>
    [...matching, hidden]
      .filter(
        (row) =>
          (!afterEntityId || row.entityId > afterEntityId) &&
          (!search || row.name.includes(search)),
      )
      .slice(0, limit),
  );
  const app = createContactsExportRoutes(
    service,
    createTestScopes({ repositories: { forSession: async () => scope.repositories } }),
  );
  const response = await app.request(
    "/export?organizationId=org&kind=companies&format=json&search=%20North%20",
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(
    matching.map(({ entityId, name, website, domain, archivedAt }) => ({
      entityId,
      name,
      website,
      domain,
      archivedAt,
    })),
  );
  listCompanies.mockClear();
  const invalid = await app.request(
    `/export?organizationId=org&kind=companies&search=${"x".repeat(201)}`,
  );
  expect(invalid.status).toBe(400);
  expect(listCompanies).not.toHaveBeenCalled();
});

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

test("first-page app and access errors fail inside serviceResult before HTTP 200 streaming starts", async () => {
  for (const [error, status, code] of [
    [new AppDisabledError(), 403, "APP_DISABLED"],
    [new AccessDeniedError(), 404, "NOT_FOUND"],
  ] as const) {
    const { scope, listCompanies } = fixture();
    listCompanies.mockRejectedValue(error);
    const app = createContactsExportRoutes(
      service,
      createTestScopes({ repositories: { forSession: async () => scope.repositories } }),
    );
    const response = await app.request("/export?organizationId=org&kind=companies");
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ success: false, error: { code } });
  }
});

test("attachment responses are private and foreign workspace requests are rejected before reads", async () => {
  const { scope, listCompanies } = fixture();
  const app = createContactsExportRoutes(
    service,
    createTestScopes({ repositories: { forSession: async () => scope.repositories } }),
  );
  const response = await app.request("/export?organizationId=org&kind=companies");
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
  expect(response.headers.get("content-disposition")).toBe('attachment; filename="companies.csv"');
  expect(response.headers.get("cache-control")).toBe("no-store");
  listCompanies.mockClear();
  const foreign = await app.request("/export?organizationId=foreign&kind=companies");
  expect(foreign.status).toBe(403);
  expect(listCompanies).not.toHaveBeenCalled();
  expect(await foreign.text()).not.toContain("Customer");
});

test("export requires a verified session and validates kind before reading records", async () => {
  const { scope, listCompanies } = fixture();
  for (const session of [
    null,
    { ...scope.session, user: { ...scope.session.user, emailVerified: false } },
  ]) {
    const app = createContactsExportRoutes(
      service,
      createTestScopes({
        api: {
          getSession: async () => session,
          getActiveMemberRole: async () => ({ role: "owner" }),
        },
      }),
    );
    expect((await app.request("/export?organizationId=org&kind=companies")).status).toBe(
      session ? 403 : 401,
    );
  }
  const app = createContactsExportRoutes(service, createTestScopes());
  expect((await app.request("/export?organizationId=org&kind=interactions")).status).toBe(400);
  expect(listCompanies).not.toHaveBeenCalled();
});
