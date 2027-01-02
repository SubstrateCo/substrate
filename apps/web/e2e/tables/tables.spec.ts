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
  await page.getByRole("radio", { name: "Edit", exact: true }).click();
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

test("making a workspace table private clears another member’s open grid without a reload", async ({
  actors,
  client,
}) => {
  const { table } = await seeded(actors.sender);
  const owner = await client(actors.sender);
  await visit(owner, undefined, "/tables", { tableId: table.entityId });
  await owner.page.getByRole("button", { name: "Share", exact: true }).click();
  const sheet = owner.page.getByRole("dialog", { name: `Share ${table.name}`, exact: true });
  const access = sheet.getByRole("combobox", { name: "General access", exact: true });
  await expect(access).toHaveText("Private");
  await access.click();
  await owner.page.getByRole("option", { name: "Workspace can view", exact: true }).click();
  await owner.page.getByRole("button", { name: "Allow workspace viewing", exact: true }).click();
  await expect(access).toHaveText("Workspace can view");

  const viewer = await client(actors.member);
  await visit(viewer, undefined, "/tables", { tableId: table.entityId });
  await expect(viewer.page.getByRole("heading", { name: table.name, exact: true })).toBeVisible();
  const cell = viewer.page.getByText("Review onboarding", { exact: true });
  await expect(cell).toBeVisible();
  await expect(
    viewer.page.getByRole("button", { name: "Edit Work item: Review onboarding", exact: true }),
  ).toHaveCount(0);

  await access.click();
  await owner.page.getByRole("option", { name: "Private", exact: true }).click();
  const confirm = owner.page.getByRole("dialog", { name: `Make ${table.name} private?` });
  await confirm.getByRole("button", { name: "Make private", exact: true }).click();
  await expect(viewer.page.getByRole("heading", { name: "Table unavailable" })).toBeVisible();
  await expect(cell).toHaveCount(0);
  await expect(viewer.page.getByText(table.name, { exact: true })).toHaveCount(0);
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
