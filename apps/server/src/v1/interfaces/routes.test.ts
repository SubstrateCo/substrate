import type { interfaceCreateRequest } from "@substrate/contracts/interfaces";

import { appFixture, createClientApp, createTestScopes, scopeFixture } from "../../test-support";
import { expect, test } from "bun:test";
import type { z } from "zod";

type InterfaceRequest = z.input<typeof interfaceCreateRequest>;

test("interface authoring validates definitions before writing and passes normalized inputs without workspace fields", async () => {
  const deps = appFixture();
  const base = scopeFixture();
  const inputs: unknown[] = [];
  const interfaceId = crypto.randomUUID();
  const repositories: typeof base.repositories = {
    ...base.repositories,
    interfaces: {
      ...base.repositories.interfaces,
      create: async (input) => {
        inputs.push(input);
        // SAFETY: The transaction fixture calls the native method, before commit wrapping.
        return { ...input, interfaceId, version: 1 } as never;
      },
    },
    // SAFETY: This boundary test reaches only interfaces.create within the transaction.
    transaction: async (run) => ({ result: await run(repositories as never), hints: [] }),
  };
  deps.scopes = createTestScopes({ repositories: { forSession: async () => repositories } });
  const app = createClientApp(deps);
  const input = {
    organizationId: "org",
    requestId: crypto.randomUUID(),
    name: "  Overview  ",
    definition: { script: '  return Text("Overview")  ' },
  };
  const request = (body: InterfaceRequest) =>
    app.request("/api/v1/interfaces", {
      method: "POST",
      headers: { Origin: "http://localhost:3000", "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const response = await request(input);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    success: true,
    data: { interfaceId, name: "Overview", description: "", version: 1 },
  });
  expect(inputs).toEqual([
    {
      requestId: input.requestId,
      name: "Overview",
      description: "",
      definition: { sources: [], script: 'return Text("Overview")' },
    },
  ]);
  const source = { key: "orders", tableId: crypto.randomUUID(), columns: [crypto.randomUUID()] };
  expect(
    (
      await request({
        ...input,
        definition: { ...input.definition, sources: [source, source] },
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await request({
        ...input,
        definition: { ...input.definition, root: { type: "Text", props: { text: "Both" } } },
      })
    ).status,
  ).toBe(400);
  type Tree = { type: "Row"; children: Tree[] };
  let deep: Tree = { type: "Row", children: [] };
  for (let i = 0; i < 25; i++) deep = { type: "Row", children: [deep] };
  const leaf: Tree = { type: "Row", children: [] };
  const wide: Tree = {
    type: "Row",
    children: Array.from({ length: 1000 }, () => ({ type: "Row", children: [leaf, leaf] })),
  };
  for (const root of [deep, wide])
    expect((await request({ ...input, definition: { root } })).status).toBe(400);
  expect(inputs).toHaveLength(1);
});
