import { visit, type Actor } from "../test-support/fixtures";
import { test } from "../test-support/workspace-fixtures";
import { seeded, write, type Row, type Table } from "./test-support";
import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

async function linkedRows(account: Actor) {
  const target = await seeded(account);
  const second = await write<{ rows: Row[] }>(account, {
    action: "mutateRows",
    tableId: target.table.entityId,
    requestId: randomUUID(),
    expectedSchemaVersion: target.table.schemaVersion,
    mutations: [{ action: "create", values: { [target.text]: "Second review" } }],
  });
  const fieldId = randomUUID();
  const table = await write<Table>(account, {
    action: "createTable",
    requestId: randomUUID(),
    name: `Reference notes ${randomUUID().slice(-6)}`,
    columns: [
      {
        id: fieldId,
        name: "Reviews",
        type: "record",
        types: ["table_row"],
        multiple: true,
        targetTableId: target.table.entityId,
      },
    ],
  });
  const created = await write<{ rows: Row[] }>(account, {
    action: "mutateRows",
    tableId: table.entityId,
    requestId: randomUUID(),
    expectedSchemaVersion: table.schemaVersion,
    mutations: [
      {
        action: "create",
        values: { [fieldId]: [target.row.entityId, second.rows[0]!.entityId] },
      },
    ],
  });
  const noted = await write<{ rows: Row[] }>(account, {
    action: "mutateRows",
    tableId: table.entityId,
    requestId: randomUUID(),
    expectedSchemaVersion: table.schemaVersion,
    mutations: [
      {
        action: "update",
        rowId: created.rows[0]!.entityId,
        expectedVersion: created.rows[0]!.version,
        referenceNotes: [
          { fieldId, entityId: target.row.entityId, note: "First reference context" },
          { fieldId, entityId: second.rows[0]!.entityId, note: "Second reference context" },
        ],
      },
    ],
  });
  return { table, row: noted.rows[0]!, fieldId, targetId: target.row.entityId };
}

test("a stale reference note keeps its draft instead of overwriting a concurrent note", async ({
  account,
  client,
}) => {
  const linked = await linkedRows(account);
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/tables", {
    tableId: linked.table.entityId,
    rowId: linked.row.entityId,
  });
  await page.getByRole("button", { name: "Edit note for Review onboarding", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Reference note", exact: true });
  await editor.getByLabel("Note", { exact: true }).fill("My unsaved context");
  await write(account, {
    action: "mutateRows",
    tableId: linked.table.entityId,
    requestId: randomUUID(),
    expectedSchemaVersion: linked.table.schemaVersion,
    mutations: [
      {
        action: "update",
        rowId: linked.row.entityId,
        expectedVersion: linked.row.version,
        referenceNotes: [
          { fieldId: linked.fieldId, entityId: linked.targetId, note: "Concurrent context" },
        ],
      },
    ],
  });
  await expect(editor.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await expect(editor.getByLabel("Note", { exact: true })).toHaveValue("My unsaved context");
  await expect(editor.getByRole("alert")).toContainText("Your draft has not been saved.");
  await editor.getByRole("button", { name: "Discard draft and load latest", exact: true }).click();
  await expect(editor.getByLabel("Note", { exact: true })).toHaveValue("Concurrent context");
  await editor.getByLabel("Note", { exact: true }).fill("Revised context");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("Revised context", { exact: true })).toBeVisible();
});

test("clearing one reference note preserves both links and the other reference note", async ({
  account,
  client,
}) => {
  const linked = await linkedRows(account);
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/tables", {
    tableId: linked.table.entityId,
    rowId: linked.row.entityId,
  });
  await page.getByRole("button", { name: "Edit note for Review onboarding", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Reference note", exact: true });
  await editor.getByLabel("Note", { exact: true }).fill("");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await page.reload();
  const sheet = page.getByRole("dialog", { name: "Table row", exact: true });
  await expect(sheet.getByText("First reference context", { exact: true })).toHaveCount(0);
  await expect(sheet.getByText("Second reference context", { exact: true })).toBeVisible();
  await expect(sheet.getByRole("link", { name: "Review onboarding", exact: true })).toBeVisible();
  await expect(sheet.getByRole("link", { name: "Second review", exact: true })).toBeVisible();
  await sheet.getByRole("button", { name: "Edit note for Review onboarding", exact: true }).click();
  await expect(editor.getByLabel("Note", { exact: true })).toHaveValue("");
});
