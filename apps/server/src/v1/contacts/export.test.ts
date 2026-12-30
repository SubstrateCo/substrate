import { AccessDeniedError, AppDisabledError, PermissionRequiredError } from "@substrate/database";

import { createTestEndpoints, createTestScopes, scopeFixture } from "../../test-support";
import { exportContacts } from "./export";
import { createContactsExportRoutes } from "./export-routes";
import { expect, mock, test } from "bun:test";

test("JSON exports use the same safe fields without changing formula-like names", async () => {
  const { scope, listCompanies } = fixture();
  listCompanies.mockResolvedValue([account("customer", "=North")]);
  const app = exportApp(scope);
  const response = await app.request("/export?organizationId=org&kind=companies&format=json");
  expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
  expect(response.headers.get("content-disposition")).toBe('attachment; filename="companies.json"');
  expect(await response.json()).toEqual([
    { entityId: "customer", name: "=North", website: null, domain: null, archivedAt: null },
  ]);
});

test("contact exports select named public fields, not private row data", async () => {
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
  };
  const result = await exportContacts(scope, {
    organizationId: "org",
    kind: "contacts",
    archived: "all",
  });
  if (!result.success) throw new Error("Expected an export stream");
  expect(await Array.fromAsync(result.data.records)).toEqual([
    {
      entityId: "contact",
      displayName: "Ada Lovelace",
      givenName: "Ada",
      familyName: "Lovelace",
      archivedAt,
    },
  ]);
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

test("company exports omit retired columns from the header and rows", async () => {
  const { scope, listCompanies } = fixture(true, ["website"]);
  listCompanies.mockResolvedValue([account("customer")]);
  const result = await exportContacts(scope, {
    organizationId: "org",
    kind: "companies",
    archived: "all",
  });
  if (!result.success) throw new Error("Expected an export stream");
  expect(result.data.columns).toEqual(["entityId", "name", "domain", "archivedAt"]);
  expect(await Array.fromAsync(result.data.records)).toEqual([
    { entityId: "customer", name: "Customer", domain: null, archivedAt: null },
  ]);
});

test("all matching export selects the directory's expanded search and name cursor mode", async () => {
  const { scope, listCompanies } = fixture();
  listCompanies.mockResolvedValue([account("customer")]);
  const result = await exportContacts(scope, {
    organizationId: "org",
    kind: "companies",
    archived: "active",
    search: "customer.example",
  });
  if (!result.success) throw new Error("Expected an export stream");
  expect(await Array.fromAsync(result.data.records)).toHaveLength(1);
  expect(listCompanies).toHaveBeenCalledWith({
    limit: 100,
    afterEntityId: undefined,
    archived: "active",
    search: "customer.example",
    sort: "name",
  });
});

function fixture(admin = true, retired: string[] = []) {
  const scope = scopeFixture();
  const listCompanies = mock(
    async (_options: { limit?: number; afterEntityId?: string; search?: string }) => [
      account(crypto.randomUUID()),
    ],
  );
  const requireExportAccess = async () => {
    if (!admin)
      throw new PermissionRequiredError("Organization owner or admin access is required.");
    return retired;
  };
  scope.repositories = {
    ...scope.repositories,
    companies: { ...scope.repositories.companies, listCompanies },
    contactRecords: { ...scope.repositories.contactRecords, requireExportAccess },
  };
  return { scope, listCompanies };
}

function exportApp(
  scope: ReturnType<typeof scopeFixture>,
  overrides: Parameters<typeof createTestScopes>[0] = {},
) {
  return createContactsExportRoutes(
    createTestEndpoints(
      createTestScopes({
        ...overrides,
        repositories: { forSession: async () => scope.repositories },
      }),
    ),
  );
}

test("a denied export fails with 403 before reading records", async () => {
  const { scope, listCompanies } = fixture(false);
  const app = exportApp(scope);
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
  const app = exportApp(scope);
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
  const result = await exportContacts(scope, {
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

test("a repeated company page fails before emitting duplicate records", async () => {
  const { scope, listCompanies } = fixture();
  const page = Array.from({ length: 100 }, (_, i) => account(String(i)));
  listCompanies.mockResolvedValueOnce(page).mockResolvedValueOnce(page);
  const result = await exportContacts(scope, {
    organizationId: "org",
    kind: "companies",
    archived: "all",
  });
  if (!result.success) throw new Error("Expected an export stream");
  const records = result.data.records;
  const ids = [];
  for (let i = 0; i < page.length; i++) ids.push((await records.next()).value?.entityId);
  expect(ids).toEqual(page.map((row) => row.entityId));
  expect(listCompanies).toHaveBeenCalledTimes(1);
  expect(await records.next().catch((error: Error) => error)).toMatchObject({
    message: expect.stringContaining("cursor"),
  });
});

test("first-page app and access errors fail inside serviceResult before HTTP 200 streaming starts", async () => {
  for (const [error, status, code] of [
    [new AppDisabledError(), 403, "APP_DISABLED"],
    [new AccessDeniedError(), 404, "NOT_FOUND"],
  ] as const) {
    const { scope, listCompanies } = fixture();
    listCompanies.mockRejectedValue(error);
    const app = exportApp(scope);
    const response = await app.request("/export?organizationId=org&kind=companies");
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ success: false, error: { code } });
  }
});

test("attachment responses are private and foreign workspace requests are rejected before reads", async () => {
  const { scope, listCompanies } = fixture();
  const app = exportApp(scope);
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
    const app = exportApp(scope, {
      api: {
        getSession: async () => session,
        getActiveMemberRole: async () => ({ role: "owner" }),
      },
    });
    expect((await app.request("/export?organizationId=org&kind=companies")).status).toBe(
      session ? 403 : 401,
    );
  }
  const app = exportApp(scope);
  expect((await app.request("/export?organizationId=org&kind=unknown")).status).toBe(400);
  expect(listCompanies).not.toHaveBeenCalled();
});
