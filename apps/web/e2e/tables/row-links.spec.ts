import { visit } from "../test-support/fixtures";
import { test } from "../test-support/workspace-fixtures";
import { seeded, write, type Table } from "./test-support";
import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

test("filtering row candidates does not submit the surrounding cell editor", async ({
  account,
  client,
}) => {
  const target = await seeded(account);
  const table = await write<Table>(account, {
    action: "createTable",
    requestId: randomUUID(),
    name: `Dependencies ${randomUUID().slice(-6)}`,
    columns: [
      {
        id: randomUUID(),
        name: "Dependencies",
        type: "record",
        types: ["table_row"],
        multiple: true,
        targetTableId: target.table.entityId,
      },
    ],
  });
  await write(account, {
    action: "mutateRows",
    tableId: table.entityId,
    requestId: randomUUID(),
    expectedSchemaVersion: table.schemaVersion,
    mutations: [{ action: "create", values: {} }],
  });
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/tables", { tableId: table.entityId });
  await page.getByRole("radio", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "Edit Dependencies: Not set", exact: true }).click();
  const dependencies = page.getByRole("form", { name: "Edit Dependencies", exact: true });
  await dependencies.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("option", { name: "Work item", exact: true }).click();
  await page.getByRole("textbox", { name: "Work item", exact: true }).fill("Review onboarding");
  let writes = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/v1/tables/mutations") writes++;
  });
  const filteredRows = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/v1/tables/query" &&
      response
        .request()
        .postDataJSON()
        .filters.some((filter: { value?: unknown }) => filter.value === "Review onboarding"),
  );
  await page.getByRole("button", { name: "Apply filter", exact: true }).click();
  expect((await filteredRows).ok()).toBe(true);
  await expect(dependencies).toBeVisible();
  expect(writes).toBe(0);
});

test("a record cell opens its linked row in browse mode instead of editing", async ({
  account,
  client,
}) => {
  const target = await seeded(account);
  const related = randomUUID();
  const table = await write<Table>(account, {
    action: "createTable",
    requestId: randomUUID(),
    name: `Resources ${randomUUID().slice(-6)}`,
    columns: [
      {
        id: related,
        name: "Related work",
        type: "record",
        types: ["table_row"],
        multiple: false,
        targetTableId: target.table.entityId,
      },
    ],
  });
  await write(account, {
    action: "mutateRows",
    tableId: table.entityId,
    requestId: randomUUID(),
    expectedSchemaVersion: table.schemaVersion,
    mutations: [{ action: "create", values: { [related]: [target.row.entityId] } }],
  });
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/tables", { tableId: table.entityId });
  await page.getByRole("link", { name: "Review onboarding", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Table row", exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`record=${target.row.entityId}`));
  await expect(page.getByRole("form", { name: "Edit Related work" })).toHaveCount(0);
});
