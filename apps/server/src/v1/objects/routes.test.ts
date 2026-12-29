import type {
  createRelationFieldInput,
  patchRelationsInput,
} from "@substrate/contracts/objects/relations";

import { appFixture, createClientApp, createTestScopes, scopeFixture } from "../../test-support";
import { expect, test } from "bun:test";
import type { z } from "zod";

type RelationRequest = (
  | z.input<typeof createRelationFieldInput>
  | z.input<typeof patchRelationsInput>
) & { organizationId: string };

test("relation routes normalize field definitions and reject incomplete expected values before writing", async () => {
  const deps = appFixture();
  const base = scopeFixture();
  const created: unknown[] = [];
  const patched: unknown[] = [];
  const fieldId = crypto.randomUUID();
  const entityId = crypto.randomUUID();
  const values = { schemaVersion: 1, version: 1, fields: [], values: {} };
  deps.scopes = createTestScopes({
    repositories: {
      forSession: async () => ({
        ...base.repositories,
        relations: {
          ...base.repositories.relations,
          create: async (input) => {
            created.push(input);
            return { result: { schemaVersion: 1 }, hints: [] };
          },
          patch: async (input) => {
            patched.push(input);
            return { result: values, hints: [] };
          },
        },
      }),
    },
  });
  const app = createClientApp(deps);
  const request = (path: string, method: string, body: RelationRequest) =>
    app.request(`/api/v1/objects/${path}`, {
      method,
      headers: { Origin: "http://localhost:3000", "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const field = { id: fieldId, name: "  Reviewer  ", type: "actor" as const, multiple: false };
  const create = await request("relation-fields", "POST", {
    organizationId: "org",
    objectKey: "company",
    expectedSchemaVersion: 0,
    field,
  });
  expect(create.status).toBe(200);
  expect(created).toEqual([
    {
      objectKey: "company",
      expectedSchemaVersion: 0,
      field: { ...field, name: "Reviewer" },
    },
  ]);
  const patch = {
    organizationId: "org",
    objectKey: "company" as const,
    entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    expectedValues: { [fieldId]: [] },
    clear: [fieldId],
  };
  const saved = await request("relations", "PATCH", patch);
  expect(saved.status).toBe(200);
  expect(await saved.json()).toEqual({ success: true, data: values });
  const { organizationId: _, ...expected } = patch;
  expect(patched).toEqual([expected]);
  expect((await request("relations", "PATCH", { ...patch, expectedValues: {} })).status).toBe(400);
  expect(
    (
      await request("relations", "PATCH", {
        ...patch,
        set: { [fieldId]: [crypto.randomUUID()] },
      })
    ).status,
  ).toBe(400);
  expect(patched).toHaveLength(1);
});
