import { coreAppIds } from "@substrate/contracts/apps";

import { conversation, post, test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("a saved file stays connected through a record link, message mention, and task attachment", async ({
  account,
  client,
}) => {
  test.setTimeout(30_000);
  const enabled = await account.request.patch("/api/v1/organizations/apps", {
    data: {
      organizationId: account.organizationId,
      enabledApps: [...coreAppIds, "tasks"],
    },
  });
  expect(enabled.ok()).toBe(true);
  const channel = await conversation(account);
  const project = await post<{ id: string }>(account, "tasks/mutations", {
    organizationId: account.organizationId,
    action: "createProject",
    name: "Product launch",
  });
  const task = await post<{ id: string }>(account, "tasks/mutations", {
    organizationId: account.organizationId,
    action: "createTask",
    projectEntityId: project.id,
    title: "Review Product sync decisions",
  });
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/files");
  await page.getByLabel("Choose files to upload", { exact: true }).setInputFiles({
    name: "Product sync transcript.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(
      "PRODUCT SYNC · DECEMBER 1\n\nMaya: The launch is on track for Friday.\n\nJordan: I will share the final brief after this meeting.\n\nDecisions\n• Ship the Files app with folders and record links.\n• Keep permissions explicit when sharing a transcript.\n\nNext steps\nMaya — Review the launch checklist.\nJordan — Send the updated brief.",
    ),
  });
  await expect(
    page.getByRole("link", { name: "Product sync transcript.txt", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Product sync transcript.txt", exact: true }).click();
  await expect(
    page.getByText("Maya: The launch is on track for Friday.", { exact: false }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Link record", exact: true }).click();
  const linkDialog = page.getByRole("dialog", { name: "Link record", exact: true });
  await linkDialog.getByRole("combobox").click();
  await page.getByLabel("Search records", { exact: true }).fill("Review Product sync");
  await page.getByRole("option", { name: /Review Product sync decisions/ }).click();
  await linkDialog.getByRole("button", { name: "Link record", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "Review Product sync decisions", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Close file", exact: false }).click();
  await visit(user, channel.id);
  const composer = page.getByRole("textbox").last();
  await composer.fill("@file:Product");
  await page.getByRole("option", { name: /Product sync/ }).click();
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "Product sync transcript.txt", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Product sync transcript.txt", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Product sync transcript.txt", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Review Product sync decisions", exact: true }),
  ).toBeVisible();
  await visit(user, undefined, "/tasks", { projectId: project.id, taskId: task.id });
  await expect(
    page.getByRole("link", { name: "Product sync transcript.txt", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add to task", exact: true }).click();
  await page.getByRole("button", { name: "Choose from Files", exact: true }).click();
  const chooseFile = page.getByRole("dialog", { name: "Choose from Files", exact: true });
  await chooseFile.getByRole("combobox").click();
  await page.getByLabel("Search files", { exact: true }).fill("Product sync");
  await page.getByRole("option", { name: /Product sync transcript.txt/ }).click();
  await chooseFile.getByRole("button", { name: "Review attachment", exact: true }).click();
  const confirmAttachment = page.getByRole("dialog", {
    name: "Attach Product sync transcript.txt?",
    exact: true,
  });
  await confirmAttachment.getByRole("button", { name: "Attach file", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "Download Product sync transcript.txt", exact: true }),
  ).toBeVisible();
});
