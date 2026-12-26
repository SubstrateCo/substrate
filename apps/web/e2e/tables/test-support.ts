import type { ServiceResult } from "@substrate/contracts/result";
import type { RowValues, TableColumn, TablesWrite } from "@substrate/contracts/tables/input";

import type { Actor, Client } from "../test-support/fixtures";
import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

export type Table = {
  entityId: string;
  name: string;
  schemaVersion: number;
  columns: TableColumn[];
};
export type Row = { entityId: string; version: number; values: RowValues };
type TableWrite<T = TablesWrite> = T extends TablesWrite ? Omit<T, "organizationId"> : never;

export async function write<T>(actor: Actor, data: TableWrite): Promise<T> {
  const response = await actor.request.post("/api/v1/tables/mutations", {
    data: { organizationId: actor.organizationId, ...data },
  });
  const result: ServiceResult<T> = await response.json();
  expect(result.success, JSON.stringify(result)).toBe(true);
  if (!result.success) throw new Error(result.error.message);
  return result.data;
}

export async function seeded(actor: Actor) {
  const text = randomUUID();
  const table = await write<Table>(actor, {
    action: "createTable",
    requestId: randomUUID(),
    name: `Launch tracker ${randomUUID().slice(-6)}`,
    columns: [{ id: text, name: "Work item", type: "text", multiline: false }],
    primaryColumnId: text,
  });
  const result = await write<{ rows: Row[] }>(actor, {
    action: "mutateRows",
    tableId: table.entityId,
    requestId: randomUUID(),
    expectedSchemaVersion: table.schemaVersion,
    mutations: [{ action: "create", values: { [text]: "Review onboarding" } }],
  });
  return { table, row: result.rows[0]!, text };
}

export async function failTableReads(user: Client, path: "table" | "row") {
  const state = { status: 500 };
  await user.page.route(`**/api/v1/tables/${path}?*`, (route) =>
    route.fulfill({
      status: state.status,
      json: {
        success: false,
        error: {
          code: state.status === 500 ? "INTERNAL_ERROR" : "FORBIDDEN",
          message: "Unavailable",
        },
      },
    }),
  );
  return state;
}
