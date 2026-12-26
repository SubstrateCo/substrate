import { visit } from "../test-support/fixtures";
import { test } from "../test-support/workspace-fixtures";
import { seeded, write } from "./test-support";
import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

test("a table details draft cannot overwrite metadata changed by another writer", async ({
  account,
  client,
}) => {
  const source = await seeded(account);
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/tables", { tableId: source.table.entityId });
  await page.getByRole("button", { name: "More actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Table details", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Table details", exact: true });
  await editor.getByLabel("Description", { exact: true }).fill("Unsaved description");
  await editor.getByLabel("Aliases, one per line", { exact: true }).fill("Launch work");
  await editor.getByRole("button", { name: "Add term", exact: true }).click();
  await editor.getByLabel("Term 1", { exact: true }).fill("Ready");
  await editor.getByLabel("Definition 1", { exact: true }).fill("Reviewed by the launch team.");
  await write(account, {
    action: "updateTable",
    tableId: source.table.entityId,
    requestId: randomUUID(),
    expectedSchemaVersion: source.table.schemaVersion,
    description: "Concurrent description",
    aliases: ["Launch tracker"],
    terms: [{ name: "Ready", definition: "Approved by the owner." }],
  });
  await expect(editor.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await expect(editor.getByLabel("Description", { exact: true })).toHaveValue(
    "Unsaved description",
  );
  await expect(editor.getByLabel("Aliases, one per line", { exact: true })).toHaveValue(
    "Launch work",
  );
  await expect(editor.getByLabel("Definition 1", { exact: true })).toHaveValue(
    "Reviewed by the launch team.",
  );
  await editor.getByRole("button", { name: "Discard draft and load latest", exact: true }).click();
  await expect(editor.getByLabel("Description", { exact: true })).toHaveValue(
    "Concurrent description",
  );
  await expect(editor.getByLabel("Aliases, one per line", { exact: true })).toHaveValue(
    "Launch tracker",
  );
  await expect(editor.getByLabel("Definition 1", { exact: true })).toHaveValue(
    "Approved by the owner.",
  );
});
