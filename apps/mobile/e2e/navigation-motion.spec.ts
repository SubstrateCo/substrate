import { captureMotion } from "./test-support/capture";
import { test } from "./test-support/fixtures";
import { signIn } from "./test-support/navigation";
import { expect } from "@playwright/test";

test("Expo web preview: Chat drill-in, tab switches and tab taps keep or reset the right place", async ({
  page,
  workspace,
}, info) => {
  await signIn(page, info, workspace);
  const row = page.getByTestId(`conversation-${workspace.conversationId}`);
  const message = page.getByTestId(`message-${workspace.messageId}`);
  await expect(row).toBeVisible();
  await captureMotion(page, info, "conversation-push", async () => {
    await row.click();
    await expect(message).toBeVisible();
  });
  await expect(page).toHaveURL(new RegExp(`/messages/${workspace.conversationId}`));
  await captureMotion(page, info, "conversation-pop", async () => {
    await page.getByRole("button", { name: "Back to chats", exact: true }).click();
    await expect(row).toBeVisible();
  });
  await expect(page).toHaveURL(/\/messages(\?|$)/);

  await page.getByTestId("new-message").click();
  await captureMotion(page, info, "new-channel-dialog-open", async () => {
    await page.getByRole("button", { name: "New channel", exact: true }).click();
    await expect(page.getByRole("heading", { name: "New channel", exact: true })).toBeVisible();
  });
  await page.getByRole("button", { name: "Cancel", exact: true }).click();

  // Another tab and back reopens Chat in the conversation the person left.
  await row.click();
  await expect(message).toBeVisible();
  await page.getByTestId("nav-tasks").click();
  await expect(page.getByTestId("tasks-screen")).toBeVisible();
  await page.getByTestId("nav-messages").click();
  await expect(message).toBeVisible();
  // Tapping the current tab returns to its start.
  await page.getByTestId("nav-messages").click();
  await expect(row).toBeVisible();
  await expect(page).toHaveURL(/\/messages(\?|$)/);
});
