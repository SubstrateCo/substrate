import { test } from "../test-support/fixtures";
import { signIn } from "../test-support/navigation";
import { expect } from "@playwright/test";

declare global {
  interface Window {
    recordOpenedLink: (url: string) => Promise<void>;
  }
}

test("Expo web preview: sent links remain clickable in conversations and threads", async ({
  page,
  workspace,
}, info) => {
  await signIn(page, info, workspace);
  await page.goto(`/?${new URLSearchParams({ conversationId: workspace.conversationId })}`);
  const shell = page.getByTestId("app-shell");
  await shell.getByRole("textbox").fill("Read https://example.com/guide and example.org/help.");
  await page.getByTestId("send-message").click();
  await expect(
    page.getByRole("link", { name: "https://example.com/guide", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "example.org/help", exact: true })).toBeVisible();
  const opened: string[] = [];
  await page.exposeFunction("recordOpenedLink", (url: string) => opened.push(url));
  await page.evaluate(() => {
    window.open = (url) => {
      void window.recordOpenedLink(String(url));
      return null;
    };
  });
  await page.getByRole("link", { name: "example.org/help", exact: true }).click();
  await expect.poll(() => opened).toContain("https://example.org/help");
  await page
    .getByTestId(`message-${workspace.messageId}`)
    .getByRole("button", { name: "1 reply", exact: true })
    .click();
  const thread = page.getByTestId("thread-screen");
  await thread
    .getByRole("textbox", { name: "Reply in thread", exact: true })
    .fill("See example.net/reply and `example.edu/code`.");
  await thread.getByTestId("send-message").click();
  await expect(thread.getByRole("link", { name: "example.net/reply", exact: true })).toBeVisible();
  await expect(thread.getByRole("link", { name: "example.edu/code", exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("link", { name: "example.net/reply", exact: true })).toBeVisible();
});
