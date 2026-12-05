import type { TableColumn } from "@substrate/contracts/tables/input";

import { test, visit } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
import { parallelSteps } from "../viewports";
import { expect, type Page } from "@playwright/test";
import { z } from "zod";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

async function capture(page: Page, name: string) {
  await captureScreenshot(page, `mobile-audit-${name}`, { fullPage: false });
  expect
    .soft(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      `${name}: the page does not overflow horizontally`,
    )
    .toBe(true);
}

test("mobile audit: every table cell editor and column configuration", async ({
  account,
  client,
}) => {
  test.setTimeout(90_000);
  const apps = await account.request.patch("/api/v1/organizations/apps", {
    data: {
      organizationId: account.organizationId,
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
  expect(apps.ok()).toBe(true);
  const columns: TableColumn[] = [
    { id: crypto.randomUUID(), name: "Text", type: "text", multiline: false },
    { id: crypto.randomUUID(), name: "Notes", type: "text", multiline: true },
    {
      id: crypto.randomUUID(),
      name: "Budget",
      type: "number",
      format: "currency",
      currency: "USD",
      decimals: 2,
    },
    { id: crypto.randomUUID(), name: "Owner", type: "actor", multiple: true },
    { id: crypto.randomUUID(), name: "Approved", type: "checkbox" },
    { id: crypto.randomUUID(), name: "Due", type: "date" },
    { id: crypto.randomUUID(), name: "Scheduled", type: "datetime" },
    { id: crypto.randomUUID(), name: "Website", type: "url" },
    {
      id: crypto.randomUUID(),
      name: "Stage",
      type: "select",
      options: [{ id: crypto.randomUUID(), name: "Ready" }],
    },
    {
      id: crypto.randomUUID(),
      name: "Tags",
      type: "multi_select",
      options: [{ id: crypto.randomUUID(), name: "Launch" }],
    },
  ];
  const created = await account.request.post("/api/v1/tables/mutations", {
    data: {
      action: "createTable",
      organizationId: account.organizationId,
      requestId: crypto.randomUUID(),
      name: "All mobile cell editors",
      columns,
    },
  });
  expect(created.ok()).toBe(true);
  const { data: table } = z
    .object({ data: z.object({ entityId: z.string() }) })
    .parse(await created.json());
  const row = await account.request.post("/api/v1/tables/mutations", {
    data: {
      action: "mutateRows",
      organizationId: account.organizationId,
      tableId: table.entityId,
      requestId: crypto.randomUUID(),
      expectedSchemaVersion: 1,
      mutations: [{ action: "create", values: {} }],
    },
  });
  expect(row.ok()).toBe(true);
  // The cell editors and the table navigation have their own pages, so they run side by side.
  await parallelSteps([
    [
      "every table cell editor",
      async () => {
        const user = await client(account);
        const { page } = user;
        await visit(user, undefined, "/tables", { tableId: table.entityId });
        for (const column of columns) {
          if (column.type === "checkbox") {
            // Boolean cells are direct checkboxes with no editor dialog (8dc9a3fb).
            await expect(
              page.getByRole("checkbox", { name: column.name, exact: true }),
            ).toBeVisible();
            continue;
          }
          await page.getByRole("button", { name: new RegExp(`^Edit ${column.name}:`) }).click();
          const dialog = page.getByRole("dialog", { name: `Edit ${column.name}`, exact: true });
          await expect(dialog).toBeVisible();
          if (column.type === "datetime") {
            const scheduled = dialog.getByLabel(column.name, { exact: true });
            await expect(scheduled).toHaveAttribute("type", "datetime-local");
            await scheduled.fill("2027-02-10T09:30");
            // Reload only after the save reaches the server.
            const saved = page.waitForResponse(
              (response) =>
                new URL(response.url()).pathname === "/api/v1/tables/mutations" &&
                response.request().method() === "POST",
            );
            await dialog.getByRole("button", { name: "Save value", exact: true }).click();
            expect((await saved).ok(), "The datetime value is saved").toBe(true);
            await page.reload();
            await page.getByRole("button", { name: /^Edit Scheduled:/ }).click();
            await expect(scheduled).toHaveValue("2027-02-10T09:30");
            const instant = await page.evaluate(() => new Date("2027-02-10T09:30").toISOString());
            for (const width of [767, 768]) {
              await page.setViewportSize({ width, height: 900 });
              if (width < 768) {
                await expect(scheduled).toHaveAttribute("type", "datetime-local");
                await expect(scheduled).toHaveValue("2027-02-10T09:30");
              } else {
                await expect(scheduled).toHaveAttribute("type", "text");
                await expect(scheduled).toHaveAttribute("placeholder", "2026-12-02T09:00:00+02:00");
                await expect(scheduled).toHaveValue(instant);
                await expect(
                  dialog.getByText("Use an ISO date and time with a time-zone offset.", {
                    exact: true,
                  }),
                ).toBeVisible();
              }
            }
            await capture(page, "desktop-regression-table-datetime");
            await page.setViewportSize({ width: 390, height: 844 });
            await expect(scheduled).toHaveAttribute("type", "datetime-local");
          }
          await capture(page, `tables-cell-${column.name.toLowerCase()}`);
          await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
        }
      },
    ],
    [
      "table navigation, columns, column types, and number filter",
      async () => {
        const user = await client(account);
        const { page } = user;
        await visit(user, undefined, "/tables", { tableId: table.entityId });
        await page.getByRole("link", { name: "All tables", exact: true }).click();
        await page.getByRole("button", { name: "New table", exact: true }).click();
        const newTable = page.getByRole("dialog", { name: "New table", exact: true });
        await newTable.getByLabel("Table name", { exact: true }).fill("Second mobile table");
        await newTable.getByRole("button", { name: "Create table", exact: true }).click();
        await expect(
          page.getByRole("heading", { name: "Second mobile table", exact: true }),
        ).toBeVisible();
        await page.getByRole("link", { name: "All tables", exact: true }).click();
        const firstTable = page.getByRole("link", { name: "All mobile cell editors", exact: true });
        await expect(firstTable).toBeInViewport();
        await expect(
          page.getByRole("link", { name: "Second mobile table", exact: true }),
        ).toBeInViewport();
        await capture(page, "tables-navigation");
        await firstTable.click();
        await expect(
          page.getByRole("heading", { name: "All mobile cell editors", exact: true }),
        ).toBeVisible();
        await page.getByRole("button", { name: "Columns", exact: true }).click();
        await expect(page.getByText("Website", { exact: true }).last()).toBeVisible();
        await capture(page, "tables-columns");
        await page.keyboard.press("Escape");
        await page.getByRole("button", { name: "Add column", exact: true }).click();
        for (const type of [
          "text",
          "number",
          "actor",
          "checkbox",
          "date",
          "datetime",
          "select",
          "multi_select",
          "url",
        ]) {
          await page.getByLabel("Type", { exact: true }).selectOption(type);
          await capture(page, `tables-column-${type}`);
        }
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
        await page.getByRole("button", { name: "Filter", exact: true }).click();
        await page.getByRole("option", { name: "Budget", exact: true }).click();
        await expect(page.getByLabel("Value", { exact: true })).toBeVisible();
        await capture(page, "tables-number-filter");
      },
    ],
  ]);
});
