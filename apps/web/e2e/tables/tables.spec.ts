import { visit } from "../test-support/fixtures";
import { test } from "../test-support/workspace-fixtures";
import { failTableReads, seeded, write } from "./test-support";
import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

test("a stale cell editor keeps its draft instead of overwriting a concurrent writer", async ({
  account,
  client,
}) => {
  const stale = await seeded(account);
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/tables", { tableId: stale.table.entityId });
  await page
    .getByRole("button", { name: "Edit Work item: Review onboarding", exact: true })
    .click();
  const editor = page.getByRole("form", { name: "Edit Work item", exact: true });
  await editor.getByLabel("Work item", { exact: true }).fill("User draft");
  await write(account, {
    action: "mutateRows",
    tableId: stale.table.entityId,
    expectedSchemaVersion: stale.table.schemaVersion,
    requestId: randomUUID(),
    mutations: [
      {
        action: "update",
        rowId: stale.row.entityId,
        expectedVersion: stale.row.version,
        set: { [stale.text]: "Changed by another writer" },
      },
    ],
  });
  await expect(editor.getByRole("button", { name: "Save value", exact: true })).toBeDisabled();
  await expect(editor.getByLabel("Work item", { exact: true })).toHaveValue("User draft");
  await expect(editor.getByRole("alert")).toContainText("Your draft has not been saved.");
  await editor.getByRole("button", { name: "Discard draft and load latest", exact: true }).click();
  await expect(editor.getByLabel("Work item", { exact: true })).toHaveValue(
    "Changed by another writer",
  );
});

test("losing table access after a failed refresh removes both the grid and its open row", async ({
  account,
  client,
}) => {
  const lost = await seeded(account);
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/tables", {
    tableId: lost.table.entityId,
    rowId: lost.row.entityId,
  });
  const heading = page.getByRole("heading", { name: lost.table.name, exact: true });
  const sheet = page.getByRole("dialog", { name: "Table row", exact: true });
  await expect(heading).toBeVisible();
  await expect(sheet).toBeVisible();
  const reads = await failTableReads(user, "table");
  await write(account, {
    action: "updateTable",
    tableId: lost.table.entityId,
    requestId: randomUUID(),
    expectedSchemaVersion: lost.table.schemaVersion,
    name: lost.table.name,
  });
  const stale = page.locator("[data-sonner-toast]").filter({ hasText: "Couldn’t refresh table" });
  await expect(stale).toBeVisible();
  await expect(heading).toBeVisible();
  await expect(sheet).toBeVisible();
  reads.status = 403;
  await stale.getByRole("button", { name: "Retry", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: /^(Table|Row) unavailable$/ })).toBeVisible();
  await expect(heading).toHaveCount(0);
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole("button", { name: "New row", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Try again", exact: true })).toHaveCount(0);
});
