import { coreAppIds } from "@substrate/contracts/apps";

import { conversation, post, test, visit } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { expect } from "@playwright/test";

test("organize files, preview, link records, and pick a file mention", async ({
  account,
  client,
}) => {
  // A long workflow: about 13 s alone, so the 15 s default fails under load.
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
  await expect(page.getByRole("heading", { name: "All files", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "New folder", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New folder", exact: true });
  await dialog.getByLabel("Name", { exact: true }).fill("Meetings");
  await dialog.getByRole("button", { name: "Create folder", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Meetings", exact: true })).toBeVisible();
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
  await page.getByLabel("Choose files to upload", { exact: true }).setInputFiles([
    {
      name: "Launch brief.md",
      mimeType: "text/markdown",
      buffer: Buffer.from(
        "# Launch brief\n\nShip on Friday. Review the transcript before sign-off.",
      ),
    },
    {
      name: "Action items.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        "Owner,Action,Due\nMaya,Review checklist,Friday\nJordan,Send updated brief,Thursday",
      ),
    },
  ]);
  await expect(page.getByRole("link", { name: "Action items.csv", exact: true })).toBeVisible();
  await captureScreenshot(page, "files-folder-desktop");
  await page.getByRole("link", { name: "Product sync transcript.txt", exact: true }).click();
  await expect(
    page.getByText("Maya: The launch is on track for Friday.", { exact: false }),
  ).toBeVisible();
  const recordId = new URL(page.url()).searchParams.get("record")!;
  await page.getByRole("button", { name: "Link record", exact: true }).click();
  const linkDialog = page.getByRole("dialog", { name: "Link record", exact: true });
  await linkDialog.getByRole("combobox").click();
  await page.getByLabel("Search records", { exact: true }).fill("Review Product sync");
  await page.getByRole("option", { name: /Review Product sync decisions/ }).click();
  await linkDialog.getByRole("button", { name: "Link record", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "Review Product sync decisions", exact: true }),
  ).toBeVisible();
  await page.getByRole("heading", { name: "Product sync transcript.txt", exact: true }).click();
  await captureScreenshot(page, "files-transcript-preview");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const rename = page.getByRole("dialog", { name: "Rename", exact: true });
  await rename.getByLabel("Name", { exact: true }).fill("Product sync — transcript.txt");
  await rename.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Product sync — transcript.txt", exact: true }),
  ).toBeVisible();
  const downloadEvent = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download", exact: true }).click();
  expect((await downloadEvent).suggestedFilename()).toBe("Product sync — transcript.txt");
  await page.getByRole("button", { name: "More actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Move", exact: true }).click();
  const move = page.getByRole("dialog", {
    name: "Move Product sync — transcript.txt",
    exact: true,
  });
  await move.getByRole("button", { name: "Move item", exact: true }).click();
  await expect(page.getByText("Managed on this item", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close file", exact: false }).click();
  await visit(user, channel.id);
  const composer = page.getByRole("textbox").last();
  await composer.fill("@file:Product");
  await page.getByRole("option", { name: /Product sync/ }).click();
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "Product sync — transcript.txt", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Product sync — transcript.txt", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Product sync — transcript.txt", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Review Product sync decisions", exact: true }),
  ).toBeVisible();
  await visit(user, undefined, "/tasks", { projectId: project.id, taskId: task.id });
  await expect(
    page.getByRole("link", { name: "Product sync — transcript.txt", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add to task", exact: true }).click();
  await page.getByRole("button", { name: "Choose from Files", exact: true }).click();
  const chooseFile = page.getByRole("dialog", { name: "Choose from Files", exact: true });
  await chooseFile.getByRole("combobox").click();
  await page.getByLabel("Search files", { exact: true }).fill("Product sync");
  await page.getByRole("option", { name: /Product sync — transcript.txt/ }).click();
  await chooseFile.getByRole("button", { name: "Review attachment", exact: true }).click();
  const confirmAttachment = page.getByRole("dialog", {
    name: "Attach Product sync — transcript.txt?",
    exact: true,
  });
  await confirmAttachment.getByRole("button", { name: "Attach file", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "Download Product sync transcript.txt", exact: true }),
  ).toBeVisible();
  await post(account, "messaging/messages", {
    conversationId: channel.id,
    body: `Review @[file:${recordId}] before launch.`,
  });
  await visit(user, undefined, "/files");
  await expect(page.getByRole("link", { name: "Meetings", exact: true })).toBeVisible();
  await captureScreenshot(page, "files-root-desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("link", { name: "Meetings", exact: true })).toBeVisible();
  await captureScreenshot(page, "files-root-mobile");
  await page.getByRole("link", { name: "Meetings", exact: true }).click();
  await expect(page.getByRole("link", { name: "Launch brief.md", exact: true })).toBeVisible();
  await captureScreenshot(page, "files-folder-mobile");
});
