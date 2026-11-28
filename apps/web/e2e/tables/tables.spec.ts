import type { ServiceResult } from "@substrate/contracts/result";
import type { RowValues, TableColumn, TablesWrite } from "@substrate/contracts/tables/input";

import { conversation, post, test, visit, type Actor } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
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
      enabledApps: ["messages", "agents", "tasks", "crm", "tables"],
    },
  });
  expect(response.ok()).toBe(true);
}
async function seeded(actor: Actor, count = 3) {
  await enable(actor);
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

test("a user creates a table and a blank row without any name or title column", async ({
  account,
  client,
}) => {
  await enable(account);
  const user = await client(account);
  await visit(user, undefined, "/tables");
  await user.page.getByRole("button", { name: "New table", exact: true }).click();
  await user.page.getByLabel("Table name", { exact: true }).fill("Untitled rows are valid");
  await user.page.getByRole("button", { name: "Create table", exact: true }).click();
  await expect(
    user.page.getByRole("heading", { name: "Untitled rows are valid", exact: true }),
  ).toBeVisible();
  await user.page.getByRole("button", { name: "New row", exact: true }).click();
  await expect(user.page.getByRole("button", { name: /^Row ·/ })).toHaveCount(1);
  await expect(user.page.getByRole("columnheader", { name: /Name|Title/i })).toHaveCount(0);
  await user.page.getByRole("button", { name: "Add column", exact: true }).click();
  await user.page.getByLabel("Column name", { exact: true }).fill("Conversion");
  await user.page.getByLabel("Type", { exact: true }).selectOption("number");
  await user.page.getByLabel("Number format", { exact: true }).selectOption("percent");
  await captureScreenshot(user.page, "tables-number-column-editor");
  await user.page.getByRole("button", { name: "Save column", exact: true }).click();
  await user.page.getByRole("button", { name: "Edit Conversion: Not set", exact: true }).click();
  await user.page.getByLabel("Conversion", { exact: true }).fill("0.255");
  await user.page.getByRole("button", { name: "Save value", exact: true }).click();
  await expect(
    user.page.getByRole("button", { name: "Edit Conversion: 25.50%", exact: true }),
  ).toBeVisible();
});

test("tables opens to a list of tables and opens the chosen one", async ({ account, client }) => {
  const first = await seeded(account, 2);
  const second = await seeded(account, 1);
  const user = await client(account);
  await visit(user, undefined, "/tables");
  const list = user.page.getByRole("table");
  await expect(list.getByRole("link", { name: first.table.name, exact: true })).toBeVisible();
  await expect(list.getByRole("link", { name: second.table.name, exact: true })).toBeVisible();
  await expect(user.page.getByRole("heading", { name: first.table.name })).toHaveCount(0);
  await captureScreenshot(user.page, "tables-list-desktop");
  await list.getByRole("link", { name: second.table.name, exact: true }).click();
  await expect(
    user.page.getByRole("heading", { name: second.table.name, exact: true }),
  ).toBeVisible();
  await expect(user.page.getByRole("button", { name: /^Row ·/ })).toHaveCount(1);
  await captureScreenshot(user.page, "tables-opened-desktop");
  await user.page.getByRole("link", { name: "All tables", exact: true }).click();
  await expect(list.getByRole("link", { name: first.table.name, exact: true })).toBeVisible();
  await user.page.setViewportSize({ width: 390, height: 844 });
  await captureScreenshot(user.page, "tables-list-mobile");
  await list.getByRole("link", { name: first.table.name, exact: true }).click();
  await expect(user.page.getByRole("button", { name: /^Row ·/ })).toHaveCount(2);
  await captureScreenshot(user.page, "tables-opened-mobile");
});

test("long column names stay inside their header on a phone", async ({ account, client }) => {
  await enable(account);
  const names = [
    "Funding rounds with dates and amounts — one bullet per round",
    "Who funded each round — matched to the investor list",
  ];
  const table = await write<Table>(account, {
    action: "createTable",
    requestId: randomUUID(),
    name: `Long headers ${randomUUID().slice(-6)}`,
    columns: names.map((name) => ({ id: randomUUID(), name, type: "text", multiline: false })),
  });
  await write(account, {
    action: "mutateRows",
    tableId: table.entityId,
    requestId: randomUUID(),
    expectedSchemaVersion: 1,
    mutations: [{ action: "create", values: {} }],
  });
  const user = await client(account);
  await user.page.setViewportSize({ width: 390, height: 844 });
  await visit(user, undefined, "/tables", { tableId: table.entityId });
  for (const name of names) {
    const head = user.page.getByRole("columnheader", { name });
    const sort = head.getByRole("button");
    const [cell, button] = await Promise.all([head.boundingBox(), sort.boundingBox()]);
    expect(button!.x + button!.width).toBeLessThanOrEqual(cell!.x + cell!.width);
  }
  await captureScreenshot(user.page, "tables-long-headers-mobile");
});

test("server pages, filters and saved views work with formatted values", async ({
  account,
  client,
}) => {
  const fixture = await seeded(account, 55);
  const user = await client(account);
  await visit(user, undefined, "/tables", { tableId: fixture.table.entityId });
  await expect(user.page.getByRole("button", { name: /^Row ·/ })).toHaveCount(50);
  await expect(
    user.page.getByRole("button", { name: "Edit Budget: $1,234.57", exact: true }),
  ).toBeVisible();
  await captureScreenshot(user.page, "tables-desktop-grid");
  await user.page.getByRole("button", { name: "Next page", exact: true }).click();
  await expect(user.page.getByRole("button", { name: /^Row ·/ })).toHaveCount(5);
  await user.page.getByRole("button", { name: "Filter", exact: true }).click();
  await user.page.getByRole("option", { name: "Budget", exact: true }).click();
  await user.page.getByLabel("Budget comparison").click();
  await user.page.getByRole("option", { name: "Greater than", exact: true }).click();
  await user.page.getByLabel("Value", { exact: true }).fill("1000.5");
  await user.page.getByRole("button", { name: "Apply filter", exact: true }).click();
  await expect(user.page.getByRole("button", { name: /^Row ·/ })).toHaveCount(1);
  await user.page.getByRole("button", { name: "Save view changes", exact: true }).click();
  await user.page.getByLabel("View name", { exact: true }).fill("High budget");
  await user.page.getByRole("button", { name: "Save view", exact: true }).click();
  await expect(user.page.getByLabel("Saved view", { exact: true })).not.toHaveValue("");
  await captureScreenshot(user.page, "tables-filtered-view");
  await user.page.getByRole("button", { name: /^Row ·/ }).click();
  await expect(user.page.getByRole("dialog", { name: "Table row", exact: true })).toBeVisible();
  await expect(user.page.getByLabel("Saved view", { exact: true })).not.toHaveValue("");
  await expect(user.page.getByRole("button", { name: /^Row ·/ })).toHaveCount(1);
  await captureScreenshot(user.page, "tables-row-details");
});

test("dark mode shows applied typed filters and their editors", async ({ account, client }) => {
  const fixture = await seeded(account, 12);
  const user = await client(account);
  await user.page.addInitScript(() => localStorage.setItem("substrate-theme", "dark"));
  await visit(user, undefined, "/tables", { tableId: fixture.table.entityId });
  await expect(user.page.locator("html")).toHaveClass(/dark/);
  await expect(user.page.getByRole("button", { name: /^Row ·/ })).toHaveCount(12);
  await user.page.getByRole("button", { name: "Filter", exact: true }).click();
  await user.page.getByRole("option", { name: "Budget", exact: true }).click();
  await user.page.getByLabel("Budget comparison").click();
  await user.page.getByRole("option", { name: "Greater than", exact: true }).click();
  await user.page.getByLabel("Value", { exact: true }).fill("505");
  await captureScreenshot(user.page, "tables-dark-number-filter-editor");
  await user.page.getByRole("button", { name: "Apply filter", exact: true }).click();
  await expect(user.page.getByRole("button", { name: /^Row ·/ })).toHaveCount(7);
  await user.page.getByRole("button", { name: "Filter", exact: true }).click();
  await user.page.getByRole("option", { name: "Status", exact: true }).click();
  await user.page.getByRole("option", { name: "Ready", exact: true }).click();
  await expect(user.page.getByRole("button", { name: /^Row ·/ })).toHaveCount(4);
  await captureScreenshot(user.page, "tables-dark-select-filter-editor");
  await user.page.keyboard.press("Escape");
  await expect(user.page.getByRole("button", { name: /^Row ·/ })).toHaveCount(4);
  await captureScreenshot(user.page, "tables-dark-applied-filters");
});

test("a stale editor preserves its draft and cannot overwrite a concurrent writer", async ({
  account,
  client,
}) => {
  const fixture = await seeded(account, 1);
  const user = await client(account);
  await visit(user, undefined, "/tables", { tableId: fixture.table.entityId });
  await user.page
    .getByRole("button", { name: "Edit Work item: Review onboarding", exact: true })
    .click();
  await user.page.getByLabel("Work item", { exact: true }).fill("User draft");
  await write(account, {
    action: "mutateRows",
    tableId: fixture.table.entityId,
    expectedSchemaVersion: 1,
    requestId: randomUUID(),
    mutations: [
      {
        action: "update",
        rowId: fixture.row.entityId,
        expectedVersion: 1,
        set: { [fixture.text]: "Changed by another writer" },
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

test("the table remains usable in a narrow desktop window", async ({ account, client }) => {
  const fixture = await seeded(account);
  const user = await client(account);
  await user.page.setViewportSize({ width: 800, height: 900 });
  await visit(user, undefined, "/tables", { tableId: fixture.table.entityId });
  await expect(user.page.getByRole("button", { name: "New row", exact: true })).toBeVisible();
  await expect(user.page.getByRole("button", { name: /^Row ·/ })).toHaveCount(3);
  const width = await user.page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    page: document.documentElement.scrollWidth,
  }));
  expect(width.page).toBeLessThanOrEqual(width.viewport);
  await captureScreenshot(user.page, "tables-narrow-window");
});

test("source messages show the table and exact row, and row details link back", async ({
  account,
  client,
}) => {
  const fixture = await seeded(account, 1);
  const channel = await conversation(account);
  const message = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: channel.id,
    body: "Track this launch review in the table.",
  });
  const user = await client(account);
  await visit(user, channel.id);
  await expect(
    user.page.getByText("Track this launch review in the table.", { exact: true }),
  ).toBeVisible();
  const created = await write<{ rows: Row[] }>(account, {
    action: "mutateRows",
    tableId: fixture.table.entityId,
    expectedSchemaVersion: 1,
    requestId: randomUUID(),
    mutations: [
      {
        action: "create",
        values: { [fixture.text]: "Source-backed row" },
        sourceMessageId: message.id,
      },
    ],
  });
  const row = created.rows[0]!;
  const links = user.page.getByLabel("Linked tables and rows");
  await expect(links.getByRole("link", { name: fixture.table.name, exact: true })).toBeVisible();
  const rowLink = links.getByRole("link", {
    name: `${fixture.table.name} → Row · ${row.entityId.slice(-8)}`,
    exact: true,
  });
  await expect(rowLink).toBeVisible();
  await captureScreenshot(user.page, "tables-message-row-reference");
  await rowLink.click();
  const sheet = user.page.getByRole("dialog", { name: "Table row", exact: true });
  await expect(sheet.getByRole("link", { name: fixture.table.name, exact: true })).toBeVisible();
  await expect(
    sheet.getByText("Track this launch review in the table.", { exact: true }),
  ).toBeVisible();
  await captureScreenshot(user.page, "tables-source-row-details");
});
