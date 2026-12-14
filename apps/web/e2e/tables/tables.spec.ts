import type { ServiceResult } from "@substrate/contracts/result";
import type { RowValues, TableColumn, TablesWrite } from "@substrate/contracts/tables/input";

import { conversation, post, visit, type Actor, type Client } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { test } from "../test-support/workspace-fixtures";
import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

type Table = { entityId: string; name: string; schemaVersion: number; columns: TableColumn[] };
type Row = { entityId: string; version: number; values: RowValues };
type TableWrite<T = TablesWrite> = T extends TablesWrite ? Omit<T, "organizationId"> : never;
async function write<T>(actor: Actor, data: TableWrite): Promise<T> {
  const response = await actor.request.post("/api/v1/tables/mutations", {
    data: { organizationId: actor.organizationId, ...data },
  });
  const result: ServiceResult<T> = await response.json();
  expect(result.success, JSON.stringify(result)).toBe(true);
  if (!result.success) throw new Error(result.error.message);
  return result.data;
}
async function enable(actor: Actor) {
  const response = await actor.request.patch("/api/v1/organizations/apps", {
    data: {
      organizationId: actor.organizationId,
      enabledApps: [
        "messages",
        "contacts",
        "interactions",
        "agents",
        "files",
        "tasks",
        "crm",
        "tables",
      ],
    },
  });
  expect(response.ok()).toBe(true);
}
async function seeded(actor: Actor, count = 3) {
  const text = randomUUID(),
    budget = randomUUID(),
    rate = randomUUID(),
    approved = randomUUID(),
    status = randomUUID();
  const ready = randomUUID(),
    planned = randomUUID();
  const table = await write<Table>(actor, {
    action: "createTable",
    requestId: randomUUID(),
    name: `Launch tracker ${randomUUID().slice(-6)}`,
    columns: [
      { id: text, name: "Work item", type: "text", multiline: false },
      {
        id: budget,
        name: "Budget",
        type: "number",
        format: "currency",
        currency: "USD",
        decimals: 2,
      },
      { id: rate, name: "Conversion", type: "number", format: "percent", decimals: 1 },
      { id: approved, name: "Approved", type: "checkbox" },
      {
        id: status,
        name: "Status",
        type: "select",
        options: [
          { id: ready, name: "Ready" },
          { id: planned, name: "Planned" },
        ],
      },
    ],
  });
  const result = await write<{ rows: Row[] }>(actor, {
    action: "mutateRows",
    tableId: table.entityId,
    requestId: randomUUID(),
    expectedSchemaVersion: 1,
    mutations: Array.from({ length: count }, (_, index) => ({
      action: "create" as const,
      values: {
        [text]: index ? `Launch item ${index + 1}` : "Review onboarding",
        [budget]: index ? 500 + index : 1234.567,
        [rate]: 0.255,
        [approved]: index % 2 === 0,
        [status]: index % 2 === 0 ? ready : planned,
      },
    })),
  });
  return { table, row: result.rows[0]!, text, budget, rate, approved, status };
}

test.describe("mobile table editor", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("a saved local datetime keeps its instant after reload and switching editors", async ({
    account,
    client,
  }) => {
    await enable(account);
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
    const dialog = page.getByRole("dialog", { name: "Edit Scheduled", exact: true });
    const scheduled = dialog.getByLabel("Scheduled", { exact: true });
    const local = "2027-02-10T09:30";
    await edit.click();
    await expect(scheduled).toHaveAttribute("type", "datetime-local");
    await scheduled.fill(local);
    const saved = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/v1/tables/mutations" &&
        response.request().method() === "POST",
    );
    await dialog.getByRole("button", { name: "Save value", exact: true }).click();
    expect((await saved).ok()).toBe(true);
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

test("a stale editor preserves its draft and cannot overwrite a concurrent writer", async ({
  account,
  client,
}) => {
  await enable(account);
  const stale = await seeded(account, 1);
  const user = await client(account);

  await visit(user, undefined, "/tables", { tableId: stale.table.entityId });
  await user.page
    .getByRole("button", { name: "Edit Work item: Review onboarding", exact: true })
    .click();
  await user.page.getByLabel("Work item", { exact: true }).fill("User draft");
  await write(account, {
    action: "mutateRows",
    tableId: stale.table.entityId,
    expectedSchemaVersion: 1,
    requestId: randomUUID(),
    mutations: [
      {
        action: "update",
        rowId: stale.row.entityId,
        expectedVersion: 1,
        set: { [stale.text]: "Changed by another writer" },
      },
    ],
  });
  await user.page.getByRole("button", { name: "Save value", exact: true }).click();
  await expect(user.page.getByLabel("Work item", { exact: true })).toHaveValue("User draft");
  await expect(user.page.getByRole("button", { name: "Save value", exact: true })).toBeDisabled();
  await expect(
    user.page.getByText("This row or its schema changed.", { exact: false }),
  ).toBeVisible();
  await captureScreenshot(user.page, "tables-conflict");
  await user.page
    .getByRole("button", { name: "Discard draft and load latest", exact: true })
    .click();
  await expect(user.page.getByLabel("Work item", { exact: true })).toHaveValue(
    "Changed by another writer",
  );
});

test("an owner deletes a table, and it leaves the list", async ({ account, client }) => {
  await enable(account);
  const kept = await seeded(account, 1);
  const deleted = await seeded(account, 1);
  const user = await client(account);

  await visit(user, undefined, "/tables", { tableId: deleted.table.entityId });
  await user.page.getByRole("button", { name: "More actions", exact: true }).click();
  await user.page.getByRole("menuitem", { name: "Delete table", exact: true }).click();
  const dialog = user.page.getByRole("dialog", { name: `Delete "${deleted.table.name}"?` });
  await dialog.getByRole("button", { name: "Delete table", exact: true }).click();
  await expect(user.page.getByRole("link", { name: kept.table.name, exact: true })).toBeVisible();
  await expect(user.page.getByRole("link", { name: deleted.table.name, exact: true })).toHaveCount(
    0,
  );
  expect(new URL(user.page.url()).searchParams.has("tableId")).toBe(false);
  await user.page.reload();
  await expect(user.page.getByRole("link", { name: kept.table.name, exact: true })).toBeVisible();
  await expect(user.page.getByRole("link", { name: deleted.table.name, exact: true })).toHaveCount(
    0,
  );
});

async function failTableReads(user: Client, path: "table" | "row") {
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

test("source links stay hidden until explicitly referenced, and row details link back", async ({
  account,
  client,
}) => {
  await enable(account);
  const linked = await seeded(account, 1);
  const user = await client(account);
  const channel = await conversation(account);
  const message = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: channel.id,
    body: "Track this launch review in the table.",
  });
  await visit(user, channel.id);
  await expect(
    user.page.getByText("Track this launch review in the table.", { exact: true }),
  ).toBeVisible();
  const result = await write<{ rows: Row[] }>(account, {
    action: "mutateRows",
    tableId: linked.table.entityId,
    expectedSchemaVersion: 1,
    requestId: randomUUID(),
    mutations: [
      {
        action: "create",
        values: { [linked.text]: "Source-backed row" },
        sourceMessageId: message.id,
      },
    ],
  });
  await user.page.reload();
  await expect(
    user.page.getByText("Track this launch review in the table.", { exact: true }),
  ).toBeVisible();
  await expect(user.page.getByLabel("Linked tables and rows")).toHaveCount(0);
  await expect(user.page.getByRole("link", { name: linked.table.name, exact: true })).toHaveCount(
    0,
  );
  await expect(user.page.getByRole("link", { name: "Source-backed row", exact: true })).toHaveCount(
    0,
  );
  await post(account, "messaging/messages", {
    conversationId: channel.id,
    body: `See @[table:${linked.table.entityId}] and @[table_row:${result.rows[0]!.entityId}].`,
  });
  await expect(user.page.getByRole("link", { name: linked.table.name, exact: true })).toBeVisible();
  const rowLink = user.page.getByRole("link", { name: "Source-backed row", exact: true });
  await expect(rowLink).toBeVisible();
  await captureScreenshot(user.page, "tables-message-row-reference");
  await rowLink.click();
  const sheet = user.page.getByRole("dialog", { name: "Table row", exact: true });
  // The discussion below can mention the table too, so read the link in the details aside.
  await expect(
    sheet
      .getByRole("complementary", { name: "Record details" })
      .getByRole("link", { name: linked.table.name, exact: true }),
  ).toBeVisible();
  await expect(
    sheet.getByRole("heading", { name: "Source-backed row", exact: true }),
  ).toBeVisible();
  await expect(sheet.getByRole("region", { name: "Activity", exact: true })).toBeVisible();
  await expect(
    sheet.getByText("Track this launch review in the table.", { exact: true }),
  ).toBeVisible();
  await captureScreenshot(user.page, "tables-source-row-details");
  expect(new URL(user.page.url()).pathname).toBe("/messages");
  expect(new URL(user.page.url()).searchParams.get("record")).toBeTruthy();
  await sheet.getByRole("button", { name: "Close table row", exact: true }).click();
  await expect(sheet).toHaveCount(0);
  expect(new URL(user.page.url()).searchParams.has("record")).toBe(false);
  await expect(rowLink).toBeFocused();
});

test("tables and rows keep stale data after a failed refresh, but hide it after access is lost", async ({
  account,
  client,
}) => {
  await enable(account);
  const lostTable = await seeded(account, 1);
  const lostRow = await seeded(account, 1);
  const user = await client(account);

  await test.step("row details keep data after a failed refresh, but redact it after access is lost", async () => {
    await visit(user, undefined, "/tables", {
      tableId: lostRow.table.entityId,
      rowId: lostRow.row.entityId,
    });
    const sheet = user.page.getByRole("dialog", { name: "Table row", exact: true });
    await expect(
      sheet.getByRole("heading", { name: "Review onboarding", exact: true }),
    ).toBeVisible();
    const reads = await failTableReads(user, "row");
    await write(account, {
      action: "mutateRows",
      tableId: lostRow.table.entityId,
      requestId: randomUUID(),
      expectedSchemaVersion: 1,
      mutations: [
        {
          action: "update",
          rowId: lostRow.row.entityId,
          expectedVersion: lostRow.row.version,
          set: { [lostRow.text]: "Review onboarding" },
        },
      ],
    });
    const stale = user.page
      .locator("[data-sonner-toast]")
      .filter({ hasText: "Couldn’t refresh row" });
    await expect(stale).toBeVisible();
    await expect(
      sheet.getByRole("heading", { name: "Review onboarding", exact: true }),
    ).toBeVisible();
    reads.status = 403;
    await stale.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(
      sheet.getByRole("heading", { name: "Review onboarding", exact: true }),
    ).toHaveCount(0);
    await user.page.unroute("**/api/v1/tables/row?*");
  });

  await test.step("the table page keeps stale data but hides the grid and row sheet after access is lost", async () => {
    await visit(user, undefined, "/tables", {
      tableId: lostTable.table.entityId,
      rowId: lostTable.row.entityId,
    });
    const heading = user.page.getByRole("heading", { name: lostTable.table.name, exact: true });
    const sheet = user.page.getByRole("dialog", { name: "Table row", exact: true });
    await expect(heading).toBeVisible();
    await expect(sheet).toBeVisible();
    const reads = await failTableReads(user, "table");
    await write(account, {
      action: "updateTable",
      tableId: lostTable.table.entityId,
      requestId: randomUUID(),
      expectedSchemaVersion: 1,
      name: lostTable.table.name,
    });
    const stale = user.page
      .locator("[data-sonner-toast]")
      .filter({ hasText: "Couldn’t refresh table" });
    await expect(stale).toBeVisible();
    await expect(heading).toBeVisible();
    await expect(sheet).toBeVisible();
    reads.status = 403;
    await stale.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(user.page.getByText("Table unavailable", { exact: true })).toBeVisible();
    await expect(heading).toHaveCount(0);
    await expect(sheet).toHaveCount(0);
    await expect(user.page.getByRole("button", { name: "New row", exact: true })).toHaveCount(0);
    await expect(user.page.getByRole("button", { name: "Try again", exact: true })).toHaveCount(0);
    await expect(user.page.getByRole("link", { name: "All tables", exact: true })).toBeVisible();
  });
});
