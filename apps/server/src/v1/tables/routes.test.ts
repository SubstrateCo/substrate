import type { TablesWrite } from "@substrate/contracts/tables/input";

import { appFixture, createClientApp, createTestScopes, scopeFixture } from "../../test-support";
import { expect, test } from "bun:test";

const tableId = "00000000-0000-4000-8000-000000000001";
const columnId = "00000000-0000-4000-8000-000000000002";
const rowId = "00000000-0000-4000-8000-000000000003";

test("table HTTP reads retain repository projections and reject invalid query input before a read", async () => {
  const deps = appFixture();
  const base = scopeFixture();
  const inputs: unknown[] = [];
  const page = { rows: [], nextCursor: null, schemaVersion: 3 };
  deps.scopes = createTestScopes({
    repositories: {
      forSession: async () => ({
        ...base.repositories,
        tables: {
          ...base.repositories.tables,
          query: async (input) => {
            inputs.push(input);
            return page;
          },
        },
      }),
    },
  });
  const app = createClientApp(deps);
  const input = {
    organizationId: "org",
    tableId,
    columnIds: [columnId],
    filters: [{ fieldId: columnId, operator: "gt", value: 10 }],
    limit: 20,
  };
  const request = (data: typeof input) =>
    app.request("/api/v1/tables/query", {
      method: "POST",
      headers: { Origin: "http://localhost:3000", "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  const response = await request(input);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ success: true, data: page });
  expect(inputs).toHaveLength(1);
  const { organizationId: _, ...queryInput } = input;
  expect(inputs[0]).toMatchObject({ ...queryInput, sort: null });
  expect(inputs[0]).not.toHaveProperty("organizationId");
  expect((await request({ ...input, columnIds: ["invalid"] })).status).toBe(400);
  expect(inputs).toHaveLength(1);
});

test("table creation supplies defaults and rejects duplicate column IDs before the repository write", async () => {
  const deps = appFixture();
  const base = scopeFixture();
  const inputs: unknown[] = [];
  const table = { entityId: tableId, name: "Tracker", columns: [] };
  const repositories: typeof base.repositories = {
    ...base.repositories,
    tables: {
      ...base.repositories.tables,
      create: async (input) => {
        inputs.push(input);
        // SAFETY: The route passes through this fixture's table projection unchanged.
        return table as never;
      },
    },
    // SAFETY: This boundary test reaches only tables.create within the transaction.
    transaction: async (run) => ({ result: await run(repositories as never), hints: [] }),
  };
  deps.scopes = createTestScopes({ repositories: { forSession: async () => repositories } });
  const app = createClientApp(deps);
  const input: TablesWrite = {
    organizationId: "org",
    requestId: crypto.randomUUID(),
    action: "createTable",
    name: "  Tracker  ",
  };
  const request = (body: TablesWrite) =>
    app.request("/api/v1/tables/mutations", {
      method: "POST",
      headers: { Origin: "http://localhost:3000", "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const response = await request(input);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ success: true, data: table });
  expect(inputs).toEqual([{ requestId: input.requestId, name: "Tracker", columns: [] }]);
  const column = { id: columnId, name: "Name", type: "text" as const };
  expect((await request({ ...input, columns: [column, column] })).status).toBe(400);
  expect(inputs).toHaveLength(1);
});

test("table HTTP mutations publish committed repository results and preserve versioned row inputs", async () => {
  const deps = appFixture();
  const base = scopeFixture();
  const inputs: unknown[] = [];
  const written = { rows: [{ entityId: rowId, version: 2, values: {} }] };
  const repositories: typeof base.repositories = {
    ...base.repositories,
    tables: {
      ...base.repositories.tables,
      mutate: async (input) => {
        inputs.push(input);
        // SAFETY: The route returns the projection unchanged; this fixture supplies its asserted fields.
        return written as never;
      },
    },
    // SAFETY: This test reaches only the tables.mutate stub in the write transaction.
    transaction: async (run) => ({
      result: await run(repositories as never),
      hints: [],
    }),
  };
  const published: unknown[] = [];
  deps.publish = async (committed) => {
    published.push(committed.result);
    return committed.result;
  };
  deps.scopes = createTestScopes({
    repositories: { forSession: async () => repositories },
  });
  const input: TablesWrite = {
    action: "mutateRows",
    organizationId: "org",
    tableId,
    requestId: crypto.randomUUID(),
    expectedSchemaVersion: 3,
    mutations: [{ action: "update", rowId, expectedVersion: 1, clear: [columnId] }],
  };
  const response = await createClientApp(deps).request("/api/v1/tables/mutations", {
    method: "POST",
    headers: { Origin: "http://localhost:3000", "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ success: true, data: written });
  const { organizationId: _, action: __, ...mutationInput } = input;
  expect(inputs).toEqual([{ ...mutationInput, mutations: [{ ...input.mutations[0], set: {} }] }]);
  expect(published).toEqual([written]);
});
