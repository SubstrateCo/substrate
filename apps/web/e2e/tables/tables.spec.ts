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
async function textTable(actor: Actor, name: string, columns: string[], rows: string[][]) {
  const ids = columns.map(() => randomUUID());
  const table = await write<Table>(actor, {
    action: "createTable",
    requestId: randomUUID(),
    name: `${name} ${randomUUID().slice(-6)}`,
    columns: columns.map((column, index) => ({
      id: ids[index]!,
      name: column,
      type: "text" as const,
      multiline: false,
    })),
  });
  await write(actor, {
    action: "mutateRows",
    tableId: table.entityId,
    requestId: randomUUID(),
    expectedSchemaVersion: 1,
    mutations: rows.map((values) => ({
      action: "create" as const,
      values: Object.fromEntries(values.map((value, index) => [ids[index]!, value])),
    })),
  });
  return table;
}

test("tables opens to a list, opens the chosen one, and creates a table and blank row without any name or title column", async ({
  account,
  client,
}) => {
  await enable(account);
  const user = await client(account);
  // The creation flow starts from a workspace with no tables.
  await visit(user, undefined, "/tables");
  await test.step("a user creates a table and a blank row without any name or title column", async () => {
    await user.page.getByRole("button", { name: "New table", exact: true }).click();
    await user.page.getByLabel("Table name", { exact: true }).fill("Untitled rows are valid");
    await user.page.getByRole("button", { name: "Create table", exact: true }).click();
    await expect(
      user.page.getByRole("heading", { name: "Untitled rows are valid", exact: true }),
    ).toBeVisible();
    await user.page.getByRole("button", { name: "New row", exact: true }).click();
    await expect(user.page.getByRole("button", { name: "Open row", exact: true })).toHaveCount(1);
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

  const first = await seeded(account, 2);
  const second = await seeded(account, 1);
  await visit(user, undefined, "/tables");
  const list = user.page.getByRole("table");

  await test.step("tables opens to a list of tables and opens the chosen one", async () => {
    await expect(list.getByRole("link", { name: first.table.name, exact: true })).toBeVisible();
    await expect(list.getByRole("link", { name: second.table.name, exact: true })).toBeVisible();
    await expect(user.page.getByRole("heading", { name: first.table.name })).toHaveCount(0);
    await captureScreenshot(user.page, "tables-list-desktop");
    await list.getByRole("link", { name: second.table.name, exact: true }).click();
    await expect(
      user.page.getByRole("heading", { name: second.table.name, exact: true }),
    ).toBeVisible();
    await expect(user.page.getByRole("button", { name: "Open row", exact: true })).toHaveCount(1);
    await captureScreenshot(user.page, "tables-opened-desktop");
    await user.page.getByRole("link", { name: "All tables", exact: true }).click();
    await expect(list.getByRole("link", { name: first.table.name, exact: true })).toBeVisible();
  });

  await test.step("a phone opens the chosen table from the list", async () => {
    await user.page.setViewportSize({ width: 390, height: 844 });
    await captureScreenshot(user.page, "tables-list-mobile");
    await list.getByRole("link", { name: first.table.name, exact: true }).click();
    await expect(user.page.getByRole("button", { name: "Open row", exact: true })).toHaveCount(2);
    await captureScreenshot(user.page, "tables-opened-mobile");
  });
});

test("long headers, long URL titles and copy controls stay inside their cells, and a narrow window keeps the table usable", async ({
  account,
  client,
}) => {
  await enable(account);
  const names = [
    "Funding rounds with dates and amounts — one bullet per round",
    "Who funded each round — matched to the investor list",
  ];
  const headers = await textTable(account, "Long headers", names, [[]]);
  const source = randomUUID();
  const notes = randomUUID();
  const href = "https://github.com/macro-inc/macro/releases";
  const title =
    "Releases · macro-inc/macro — release notes, verification details, source history, release dates, supported platforms, and compatibility notes for the latest desktop release";
  const links = await write<Table>(account, {
    action: "createTable",
    requestId: randomUUID(),
    name: `URL layout ${randomUUID().slice(-6)}`,
    columns: [
      { id: source, name: "Source URL", type: "url" },
      { id: notes, name: "Verification notes", type: "text", multiline: false },
    ],
  });
  await write(account, {
    action: "mutateRows",
    tableId: links.entityId,
    requestId: randomUUID(),
    expectedSchemaVersion: 1,
    mutations: [{ action: "create", values: { [source]: href, [notes]: "Initial baseline" } }],
  });
  const narrow = await seeded(account);
  const user = await client(account);

  await test.step("long URL titles and copy controls stay inside their table cell", async () => {
    await user.page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await user.page.route("**/api/v1/links/metadata", (route) =>
      route.fulfill({ json: { success: true, data: { title } } }),
    );
    await visit(user, undefined, "/tables", { tableId: links.entityId });
    const link = user.page.getByRole("link", { name: title, exact: true });
    const copy = user.page.getByRole("button", { name: "Copy Source URL", exact: true });
    const cell = user.page.getByRole("cell").filter({ has: link });
    await expect(link).toBeVisible();
    for (const width of [1440, 800, 390]) {
      await user.page.setViewportSize({ width, height: 900 });
      const [cellBox, linkBox, copyBox] = await Promise.all([
        cell.boundingBox(),
        link.boundingBox(),
        copy.boundingBox(),
      ]);
      expect(linkBox!.x).toBeGreaterThanOrEqual(cellBox!.x);
      expect(linkBox!.x + linkBox!.width).toBeLessThanOrEqual(copyBox!.x);
      expect(copyBox!.x + copyBox!.width).toBeLessThanOrEqual(cellBox!.x + cellBox!.width);
      expect(await link.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(
        true,
      );
    }
    await expect(
      user.page.getByRole("button", { name: `Edit Source URL: ${href}`, exact: true }),
    ).toHaveCount(0);
    await copy.click();
    await expect.poll(() => user.page.evaluate(() => navigator.clipboard.readText())).toBe(href);
    await expect(
      user.page.getByRole("dialog", { name: "Edit Source URL", exact: true }),
    ).toHaveCount(0);
  });

  await test.step("the table remains usable in a narrow desktop window", async () => {
    await user.page.setViewportSize({ width: 800, height: 900 });
    await visit(user, undefined, "/tables", { tableId: narrow.table.entityId });
    await expect(user.page.getByRole("button", { name: "New row", exact: true })).toBeVisible();
    await expect(user.page.getByRole("button", { name: "Open row", exact: true })).toHaveCount(3);
    const width = await user.page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      page: document.documentElement.scrollWidth,
    }));
    expect(width.page).toBeLessThanOrEqual(width.viewport);
    await captureScreenshot(user.page, "tables-narrow-window");
  });

  await test.step("long column names stay inside their header on a phone", async () => {
    await user.page.setViewportSize({ width: 390, height: 844 });
    await visit(user, undefined, "/tables", { tableId: headers.entityId });
    await expect(user.page.getByRole("button", { name: "Open row", exact: true })).toHaveCount(1);
    for (const name of names) {
      const head = user.page.getByRole("columnheader", { name });
      const sort = head.getByRole("button");
      const [cell, button] = await Promise.all([head.boundingBox(), sort.boundingBox()]);
      expect(button!.x + button!.width).toBeLessThanOrEqual(cell!.x + cell!.width);
    }
    await captureScreenshot(user.page, "tables-long-headers-mobile");
  });
});

test("a wide table fits its rows to the desktop and phone panes and scrolls sideways", async ({
  account,
  client,
}) => {
  await enable(account);
  const columns = Array.from({ length: 12 }, (_, index) => `Field ${index + 1}`);
  const table = await textTable(
    account,
    "Wide table",
    columns,
    Array.from({ length: 60 }, (_, index) => columns.map(() => `Value ${index + 1}`)),
  );
  const user = await client(account);
  for (const viewport of [
    { name: "desktop", width: 1440, height: 900 },
    { name: "phone", width: 390, height: 844 },
  ]) {
    await test.step(`a wide table fits its rows to the ${viewport.name} pane and scrolls sideways`, async () => {
      await user.page.setViewportSize(viewport);
      await visit(user, undefined, "/tables", { tableId: table.entityId });
      const page = user.page;
      await expect(
        page.getByRole("columnheader", { name: "Field 1 (row title)", exact: true }),
      ).toBeVisible();
      await expect(page.getByRole("columnheader", { name: "Row", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Next page", exact: true })).toBeInViewport();
      const results = page.getByRole("region", { name: "table rows results", exact: true });
      const grid = results.locator("[data-slot=table-container]");
      await expect
        .poll(() => results.evaluate((element) => element.scrollHeight <= element.clientHeight))
        .toBe(true);
      const tables = page.getByRole("region", { name: table.name, exact: true });
      expect(
        await tables.evaluate((element) => {
          const pane = element.parentElement!.parentElement!;
          return pane.scrollHeight <= pane.clientHeight;
        }),
      ).toBe(true);
      const box = await grid.boundingBox();
      expect(box!.y + box!.height, "The grid scrollbar is on screen").toBeLessThanOrEqual(
        viewport.height,
      );
      expect(await grid.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(
        true,
      );
      const last = page.getByRole("columnheader", { name: "Field 12", exact: true });
      await expect(last).not.toBeInViewport();
      const open = page.getByRole("button", { name: "Open row", exact: true }).first();
      await expect(open).toBeInViewport();
      await expect(page.getByRole("group", { name: /^Actions for row / }).first()).toHaveCSS(
        "opacity",
        "1",
      );
      const before = await open.boundingBox();
      await captureScreenshot(page, `tables-wide-${viewport.name}`);
      await grid.hover();
      await page.mouse.wheel(4000, 0);
      await expect(last).toBeInViewport();
      await expect(open).toBeInViewport();
      const after = await open.boundingBox();
      expect(after!.x).toBeCloseTo(before!.x, 0);
      await captureScreenshot(page, `tables-wide-${viewport.name}-scrolled`);
      await open.click();
      const sheet = page.getByRole("dialog", { name: "Table row", exact: true });
      await expect(sheet).toBeVisible();
      await expect(sheet.getByText("Field 12", { exact: true })).toBeVisible();
      await captureScreenshot(page, `tables-wide-${viewport.name}-row-panel`);
    });
  }
});

test("Boolean cells toggle directly and unset values appear unchecked", async ({
  account,
  client,
}) => {
  await enable(account);
  const booleans = await seeded(account, 1);
  await write(account, {
    action: "mutateRows",
    tableId: booleans.table.entityId,
    requestId: randomUUID(),
    expectedSchemaVersion: 1,
    mutations: [{ action: "create", values: {} }],
  });
  const user = await client(account);

  await visit(user, undefined, "/tables", { tableId: booleans.table.entityId });
  const boxes = user.page.getByRole("checkbox", { name: "Approved", exact: true });
  await expect(boxes).toHaveCount(2);
  await expect(user.page.getByRole("checkbox", { name: "Approved", checked: true })).toHaveCount(1);
  const unset = user.page.getByRole("checkbox", { name: "Approved", checked: false });
  await expect(unset).toHaveCount(1);
  await expect(unset.locator("..")).not.toContainText("Not set");
  await unset.click();
  await expect(user.page.getByRole("checkbox", { name: "Approved", checked: true })).toHaveCount(2);
  await expect(boxes.first()).toBeEnabled();
  await expect(boxes.last()).toBeEnabled();
  await user.page.reload();
  await expect(user.page.getByRole("checkbox", { name: "Approved", checked: true })).toHaveCount(2);
  await boxes.first().click();
  await expect(user.page.getByRole("checkbox", { name: "Approved", checked: false })).toHaveCount(
    1,
  );
  await expect(boxes.first()).toBeEnabled();
  await user.page.reload();
  await expect(user.page.getByRole("checkbox", { name: "Approved", checked: false })).toHaveCount(
    1,
  );
  await expect(user.page.getByRole("dialog")).toHaveCount(0);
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

test("server pages, filters and saved views work with formatted values, and dark mode shows applied typed filters", async ({
  account,
  client,
}) => {
  await enable(account);
  const paged = await seeded(account, 55);
  const filtered = await seeded(account, 12);
  const user = await client(account);
  await user.page.addInitScript(() => localStorage.setItem("substrate-theme", "dark"));
  const open = user.page.getByRole("button", { name: "Open row", exact: true });

  await test.step("server pages, filters and saved views work with formatted values", async () => {
    await visit(user, undefined, "/tables", { tableId: paged.table.entityId });
    await expect(
      user.page.getByRole("button", { name: "Edit Budget: $1,234.57", exact: true }),
    ).toBeVisible();
    const results = user.page.getByRole("region", { name: "table rows results", exact: true });
    await expect
      .poll(() => results.evaluate((element) => element.scrollHeight <= element.clientHeight))
      .toBe(true);
    const first = await open.count();
    await captureScreenshot(user.page, "tables-desktop-grid");
    await user.page.getByRole("button", { name: "Next page", exact: true }).click();
    await expect(
      user.page.getByRole("button", { name: "Edit Budget: $1,234.57", exact: true }),
    ).toHaveCount(0);
    await expect(open).toHaveCount(Math.min(first, 55 - first));
    await user.page.getByRole("button", { name: "Filter", exact: true }).click();
    await user.page.getByRole("option", { name: "Budget", exact: true }).click();
    await user.page.getByLabel("Budget comparison").click();
    await user.page.getByRole("option", { name: "Greater than", exact: true }).click();
    await user.page.getByLabel("Value", { exact: true }).fill("1000.5");
    await user.page.getByRole("button", { name: "Apply filter", exact: true }).click();
    await expect(open).toHaveCount(1);
    await user.page.getByRole("button", { name: "Save view changes", exact: true }).click();
    await user.page.getByLabel("View name", { exact: true }).fill("High budget");
    await user.page.getByRole("button", { name: "Save view", exact: true }).click();
    await expect(user.page.getByLabel("Saved view", { exact: true })).not.toHaveValue("");
    await captureScreenshot(user.page, "tables-filtered-view");
    await open.click();
    await expect(user.page.getByRole("dialog", { name: "Table row", exact: true })).toBeVisible();
    await expect(user.page.getByLabel("Saved view", { exact: true })).not.toHaveValue("");
    await expect(open).toHaveCount(1);
    await captureScreenshot(user.page, "tables-row-details");
  });

  await test.step("dark mode shows applied typed filters and their editors", async () => {
    // Pages fit the pane, so give every seeded row room to show on one page.
    await user.page.setViewportSize({ width: 1440, height: 1400 });
    await visit(user, undefined, "/tables", { tableId: filtered.table.entityId });
    await expect(user.page.locator("html")).toHaveClass(/dark/);
    await expect(open).toHaveCount(12);
    await user.page.getByRole("button", { name: "Filter", exact: true }).click();
    await user.page.getByRole("option", { name: "Budget", exact: true }).click();
    await user.page.getByLabel("Budget comparison").click();
    await user.page.getByRole("option", { name: "Greater than", exact: true }).click();
    await user.page.getByLabel("Value", { exact: true }).fill("505");
    await captureScreenshot(user.page, "tables-dark-number-filter-editor");
    await user.page.getByRole("button", { name: "Apply filter", exact: true }).click();
    await expect(open).toHaveCount(7);
    await user.page.getByRole("button", { name: "Filter", exact: true }).click();
    await user.page.getByRole("option", { name: "Status", exact: true }).click();
    await user.page.getByRole("option", { name: "Ready", exact: true }).click();
    await expect(open).toHaveCount(4);
    await captureScreenshot(user.page, "tables-dark-select-filter-editor");
    await user.page.keyboard.press("Escape");
    await expect(open).toHaveCount(4);
    await captureScreenshot(user.page, "tables-dark-applied-filters");
  });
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
  await expect(sheet.getByRole("button", { name: "Copy link", exact: true })).toBeVisible();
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
    await expect(sheet.getByText("Could not refresh row", { exact: true })).toBeVisible();
    await expect(
      sheet.getByRole("heading", { name: "Review onboarding", exact: true }),
    ).toBeVisible();
    reads.status = 403;
    await sheet.getByRole("button", { name: "Try again", exact: true }).click();
    await expect(
      sheet.getByRole("heading", { name: "Review onboarding", exact: true }),
    ).toHaveCount(0);
    await expect(sheet.getByRole("button", { name: "Copy link", exact: true })).toHaveCount(0);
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
    await expect(user.page.getByText("Could not refresh table", { exact: true })).toBeVisible();
    await expect(heading).toBeVisible();
    await expect(sheet).toBeVisible();
    reads.status = 403;
    await user.page.getByRole("button", { name: "Try again", exact: true }).click();
    await expect(user.page.getByText("Table unavailable", { exact: true })).toBeVisible();
    await expect(heading).toHaveCount(0);
    await expect(sheet).toHaveCount(0);
    await expect(user.page.getByRole("button", { name: "New row", exact: true })).toHaveCount(0);
    await expect(user.page.getByRole("button", { name: "Try again", exact: true })).toHaveCount(0);
    await expect(user.page.getByRole("link", { name: "All tables", exact: true })).toBeVisible();
  });
});
