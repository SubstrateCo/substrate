import { AccessDeniedError } from "@substrate/database";

import { serviceResult } from "../../shared/service-result";
import { loadInterfaceData } from "./service";
import { expect, test } from "bun:test";

const source = { key: "orders", tableId: crypto.randomUUID(), columns: [crypto.randomUUID()] };
const definition = { script: 'return Text("Orders")', sources: [{ ...source, optional: true }] };
const firstPage = { rows: [], nextCursor: "next", schemaVersion: 1 };

test("an optional source still rejects a schema change on the final page", async () => {
  const result = await serviceResult(() =>
    loadInterfaceData(
      {
        query: async ({ cursor }) =>
          cursor ? { rows: [], nextCursor: null, schemaVersion: 2 } : firstPage,
      },
      definition,
    ),
  );
  expect(result).toMatchObject({ success: false, error: { code: "CONFLICT" } });
});

test("losing access during pagination hides the optional source", async () => {
  const result = await loadInterfaceData(
    {
      query: async ({ cursor }) => {
        if (cursor) throw new AccessDeniedError();
        return firstPage;
      },
    },
    definition,
  );
  expect(result).toEqual({ data: {}, unavailableSources: ["orders"] });
});
