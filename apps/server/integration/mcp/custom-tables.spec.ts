import { appIds } from "@substrate/contracts/apps";
import type { TablesWrite } from "@substrate/contracts/tables/input";

import { rejected, result } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { startToolCall } from "./turn";
import { expect } from "@playwright/test";

test("MCP and the table editor share row versions and reject conflicting edits", async ({
  actors,
  workspace,
}) => {
  const [owner] = await workspace(actors.owner);
  const { organizationId, request } = owner;
  const headers = { origin: appOrigin };
  await result(
    await request.patch("/api/v1/organizations/apps", {
      headers,
      data: { organizationId, enabledApps: appIds },
    }),
  );
  type Write<T = TablesWrite> = T extends TablesWrite
    ? Omit<T, "organizationId" | "requestId">
    : never;
  const write = (data: Write) =>
    request.post("/api/v1/tables/mutations", {
      headers,
      data: { organizationId, requestId: crypto.randomUUID(), ...data },
    });
  const name = crypto.randomUUID();
  const { entityId: tableId, schemaVersion } = await result<{
    entityId: string;
    schemaVersion: number;
  }>(
    await write({
      action: "createTable",
      name: "Suppliers",
      columns: [{ id: name, type: "text", name: "Name" }],
    }),
  );
  const call = await startToolCall(owner, "Add Juniper to Suppliers");
  const input = {
    tableId,
    requestId: crypto.randomUUID(),
    expectedSchemaVersion: schemaVersion,
    mutations: [{ action: "create", values: { [name]: "Juniper" } }],
  };
  const created = await result<{ rows: { entityId: string; version: number }[] }>(
    await call("mutate_custom_rows", input),
  );
  expect(await result(await call("mutate_custom_rows", input))).toEqual(created);
  const { entityId: rowId, version: expectedVersion } = created.rows[0]!;
  const update = { action: "update" as const, rowId, expectedVersion };
  await result(
    await write({
      action: "mutateRows",
      tableId,
      expectedSchemaVersion: schemaVersion,
      mutations: [{ ...update, set: { [name]: "Juniper Ltd" } }],
    }),
  );
  await rejected(
    await call("mutate_custom_rows", {
      ...input,
      requestId: crypto.randomUUID(),
      mutations: [{ ...update, set: { [name]: "Outdated" } }],
    }),
  );
  expect(await result(await call("query_custom_rows", { tableId }))).toMatchObject({
    items: [{ entityId: rowId, values: { [name]: "Juniper Ltd" } }],
  });
});
