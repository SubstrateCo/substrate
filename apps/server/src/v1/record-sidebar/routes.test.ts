import { appFixture, createClientApp, createTestScopes, scopeFixture } from "../../test-support";
import { expect, test } from "bun:test";

test("sidebar HTTP validates and normalizes section names before the repository mutation", async () => {
  const deps = appFixture();
  const base = scopeFixture();
  const inputs: unknown[] = [];
  const sidebar = { sections: [{ id: crypto.randomUUID(), name: "Work" }], items: [] };
  deps.scopes = createTestScopes({
    repositories: {
      forSession: async () => ({
        ...base.repositories,
        recordSidebar: {
          ...base.repositories.recordSidebar,
          mutate: async (type, action) => {
            inputs.push({ type, action });
            return { result: sidebar, hints: [] };
          },
        },
      }),
    },
  });
  const app = createClientApp(deps);
  const request = (name: string) =>
    app.request("/api/v1/record-sidebar", {
      method: "POST",
      headers: { Origin: "http://localhost:3000", "Content-Type": "application/json" },
      body: JSON.stringify({
        organizationId: "org",
        entityType: "project",
        action: "create",
        name,
      }),
    });
  expect((await request("  ")).status).toBe(400);
  expect(inputs).toEqual([]);
  const response = await request("  Work  ");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ success: true, data: sidebar });
  expect(inputs).toEqual([
    {
      type: "project",
      action: { organizationId: "org", entityType: "project", action: "create", name: "Work" },
    },
  ]);
});
