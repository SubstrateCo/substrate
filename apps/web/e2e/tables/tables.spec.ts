import { conversation, post, visit } from "../test-support/fixtures";
import { test } from "../test-support/workspace-fixtures";
import { failTableReads, seeded, write, type Row, type Table } from "./test-support";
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
  await editor.getByRole("button", { name: "Cancel edit", exact: true }).click();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Edit Work item: Changed by another writer", exact: true }),
  ).toBeVisible();
});

test("source provenance does not publish a row into a message before an explicit reference", async ({
  account,
  client,
}) => {
  const linked = await seeded(account);
  const user = await client(account);
  const { page } = user;
  const channel = await conversation(account);
  const body = "Track this launch review in the table.";
  const message = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: channel.id,
    body,
  });
  const result = await write<{ rows: Row[] }>(account, {
    action: "mutateRows",
    tableId: linked.table.entityId,
    expectedSchemaVersion: linked.table.schemaVersion,
    requestId: randomUUID(),
    mutations: [
      {
        action: "create",
        values: { [linked.text]: "Source-backed row" },
        sourceMessageId: message.id,
      },
    ],
  });
  await visit(user, channel.id);
  await expect(page.getByText(body, { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: linked.table.name, exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Source-backed row", exact: true })).toHaveCount(0);
  await post(account, "messaging/messages", {
    conversationId: channel.id,
    body: `See @[table:${linked.table.entityId}] and @[table_row:${result.rows[0]!.entityId}].`,
  });
  await expect(page.getByRole("link", { name: linked.table.name, exact: true })).toBeVisible();
  const rowLink = page.getByRole("link", { name: "Source-backed row", exact: true });
  await rowLink.click();
  const sheet = page.getByRole("dialog", { name: "Table row", exact: true });
  await expect(
    sheet.getByRole("heading", { name: "Source-backed row", exact: true }),
  ).toBeVisible();
  await expect(
    sheet
      .getByRole("complementary", { name: "Record details" })
      .getByRole("link", { name: linked.table.name, exact: true }),
  ).toBeVisible();
  await expect(sheet.getByText(body, { exact: true })).toHaveCount(0);
  await sheet.getByRole("button", { name: "Related work" }).click();
  await expect(sheet.getByText(body, { exact: true })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/messages");
  expect(new URL(page.url()).searchParams.get("record")).toBeTruthy();
  await sheet.getByRole("button", { name: "Close table row", exact: true }).click();
  await expect(sheet).toHaveCount(0);
  expect(new URL(page.url()).searchParams.has("record")).toBe(false);
  await expect(rowLink).toBeFocused();
});

test("row details retain data on refresh failure but redact it when retry loses access", async ({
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
  const sheet = page.getByRole("dialog", { name: "Table row", exact: true });
  const heading = sheet.getByRole("heading", { name: "Review onboarding", exact: true });
  await expect(heading).toBeVisible();
  const reads = await failTableReads(user, "row");
  await write(account, {
    action: "mutateRows",
    tableId: lost.table.entityId,
    requestId: randomUUID(),
    expectedSchemaVersion: lost.table.schemaVersion,
    mutations: [
      {
        action: "update",
        rowId: lost.row.entityId,
        expectedVersion: lost.row.version,
        set: { [lost.text]: "Review onboarding" },
      },
    ],
  });
  const stale = page.locator("[data-sonner-toast]").filter({ hasText: "Couldn’t refresh row" });
  await expect(stale).toBeVisible();
  await expect(heading).toBeVisible();
  reads.status = 403;
  await stale.getByRole("button", { name: "Retry", exact: true }).press("Enter");
  await expect(heading).toHaveCount(0);
  await expect(page.getByText("Row unavailable", { exact: true })).toBeVisible();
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
  await expect(page.getByRole("link", { name: "All tables", exact: true })).toBeVisible();
});

test.describe("mobile table editor", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("a saved local datetime keeps its instant after reload and switching editors", async ({
    account,
    client,
  }) => {
    const table = await write<Table>(account, {
      action: "createTable",
      requestId: randomUUID(),
      name: "Schedule",
      columns: [{ id: randomUUID(), name: "Scheduled", type: "datetime" }],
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
    const edit = page.getByRole("button", { name: /^Edit Scheduled:/ });
    const editor = page.getByRole("form", { name: "Edit Scheduled", exact: true });
    const scheduled = editor.getByLabel("Scheduled", { exact: true });
    const local = "2027-02-10T09:30";
    await edit.click();
    await expect(scheduled).toHaveAttribute("type", "datetime-local");
    await scheduled.fill(local);
    await editor.getByRole("button", { name: "Save value", exact: true }).click();
    await expect(editor).toHaveCount(0);
    await page.reload();
    await edit.click();
    await expect(scheduled).toHaveValue(local);
    const instant = await page.evaluate((value) => new Date(value).toISOString(), local);
    await page.setViewportSize({ width: 768, height: 900 });
    await expect(scheduled).toHaveValue(instant);
    await page.setViewportSize({ width: 767, height: 900 });
    await expect(scheduled).toHaveValue(local);
  });
});
