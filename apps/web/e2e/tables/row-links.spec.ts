import { visit } from "../test-support/fixtures";
import { test } from "../test-support/workspace-fixtures";
import { expect, type Request } from "@playwright/test";
import { randomUUID } from "node:crypto";

test("a row link saved from a filtered view survives reload and opens the linked row", async ({
  account,
  client,
}) => {
  const user = await client(account);
  const { page } = user;
  const name = `Linked launch ${randomUUID().slice(-6)}`;
  const source = "Review launch dependencies";
  const target = "Prepare launch materials";
  await visit(user, undefined, "/tables", { overview: "true" });
  await page.getByRole("button", { name: "New table", exact: true }).first().click();
  const create = page.getByRole("dialog", { name: "New table", exact: true });
  await create.getByLabel("Table name", { exact: true }).fill(name);
  await create.getByRole("button", { name: "Create table", exact: true }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Add column", exact: true }).click();
  const column = page.getByRole("dialog", { name: "New column", exact: true });
  await column.getByLabel("Column name", { exact: true }).fill("Work item");
  await column.getByRole("button", { name: "Create column", exact: true }).click();
  await expect(column).toHaveCount(0);
  await page.getByRole("button", { name: "Columns", exact: true }).click();
  await page.getByRole("combobox", { name: "Row title", exact: true }).click();
  await page.getByRole("option", { name: "Work item", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Row title", exact: true })).toHaveText(
    "Work item",
  );
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Add column", exact: true }).click();
  await column.getByLabel("Column name", { exact: true }).fill("Dependencies");
  await column.getByRole("combobox", { name: "Type", exact: true }).click();
  await page.getByRole("option", { name: "Records", exact: true }).click();
  await column
    .getByRole("group", { name: "Record types", exact: true })
    .getByRole("checkbox", { name: "Table rows", exact: true })
    .check();
  await column.getByRole("combobox", { name: "Target table", exact: true }).click();
  await page.getByRole("option", { name, exact: true }).click();
  await column.getByRole("button", { name: "Create column", exact: true }).click();
  await expect(column).toHaveCount(0);

  for (const title of [target, source]) {
    await page.getByRole("button", { name: "New row", exact: true }).click();
    await page.getByRole("button", { name: "Edit Work item: Not set", exact: true }).click();
    const editor = page.getByRole("form", { name: "Edit Work item", exact: true });
    await editor.getByLabel("Work item", { exact: true }).fill(title);
    await editor.getByRole("button", { name: "Save value", exact: true }).click();
    await expect(editor).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: `Edit Work item: ${title}`, exact: true }),
    ).toBeVisible();
  }
  await expect(page.getByRole("columnheader", { name: /Work item.*row title/ })).toBeVisible();

  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("option", { name: "Work item", exact: true }).click();
  await page.getByRole("textbox", { name: "Work item", exact: true }).fill(source);
  await page.getByRole("button", { name: "Apply filter", exact: true }).click();
  await expect(
    page.getByRole("button", { name: `Edit Work item: ${target}`, exact: true }),
  ).toHaveCount(0);

  const sourceRow = page.getByRole("row").filter({
    has: page.getByRole("button", { name: `Edit Work item: ${source}`, exact: true }),
  });
  await sourceRow.getByRole("button", { name: "Edit Dependencies: Not set", exact: true }).click();
  const dependencies = page.getByRole("form", { name: "Edit Dependencies", exact: true });
  await dependencies.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("option", { name: "Work item", exact: true }).click();
  await page.getByRole("textbox", { name: "Work item", exact: true }).fill(target);
  const pickerWrites: string[] = [];
  const trackPickerWrite = (request: Request) => {
    if (new URL(request.url()).pathname === "/api/v1/tables/mutations")
      pickerWrites.push(request.postData() ?? "");
  };
  page.on("request", trackPickerWrite);
  const filteredRows = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/v1/tables/query" &&
      response
        .request()
        .postDataJSON()
        .filters.some((filter: { value?: unknown }) => filter.value === target),
  );
  await page.getByRole("button", { name: "Apply filter", exact: true }).click();
  expect((await filteredRows).ok()).toBe(true);
  page.off("request", trackPickerWrite);
  expect(pickerWrites, "Filtering candidates must not submit the cell editor").toEqual([]);
  const candidates = dependencies.getByRole("list", { name: `Rows in ${name}`, exact: true });
  await expect(candidates.getByRole("button", { name: target, exact: true })).toBeVisible();
  await expect(candidates.getByRole("button", { name: source, exact: true })).toHaveCount(0);
  await candidates.getByRole("button", { name: target, exact: true }).click();
  await dependencies.getByRole("button", { name: "Save value", exact: true }).click();
  await expect(dependencies).toHaveCount(0);
  await expect(
    sourceRow.getByRole("button", { name: `Edit Dependencies: ${target}`, exact: true }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Save view", exact: true }).click();
  const view = page.getByRole("dialog", { name: "Save view", exact: true });
  await view.getByLabel("View name", { exact: true }).fill("Dependency review");
  await view.getByRole("button", { name: "Save view", exact: true }).click();
  await expect(view).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "View: Dependency review", exact: true }),
  ).toBeVisible();
  await expect(
    sourceRow.getByRole("button", { name: `Edit Dependencies: ${target}`, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: `Edit Work item: ${target}`, exact: true }),
  ).toHaveCount(0);
  await sourceRow.getByRole("button", { name: "Open row", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Table row", exact: true });
  await expect(sheet.getByRole("heading", { name: source, exact: true })).toBeVisible();
  await sheet
    .getByRole("complementary", { name: "Record details" })
    .getByRole("link", { name: target, exact: true })
    .click();
  await expect(sheet.getByRole("heading", { name: target, exact: true })).toBeVisible();
  await page.reload();
  await expect(sheet.getByRole("heading", { name: target, exact: true })).toBeVisible();
});
