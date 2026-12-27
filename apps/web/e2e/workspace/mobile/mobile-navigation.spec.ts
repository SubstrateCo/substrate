import { conversation, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test("workspace opens when the browser lacks idle callbacks", async ({ actors, client }) => {
  const channel = await conversation(actors.sender);
  const { page } = await client(actors.sender);
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, "requestIdleCallback");
    Reflect.deleteProperty(window, "cancelIdleCallback");
  });
  await page.goto("/messages");
  await expect(
    page.getByRole("complementary", { name: "Conversations", exact: true }),
  ).toContainText(channel.name);
});

test("leaving Settings through a bottom app tab does not trap the app on a route error", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender);
  const user = await client(actors.sender);
  const { page } = user;
  await visit(user, channel.id);
  const navigation = page.getByRole("navigation", { name: "Apps", exact: true });
  await navigation.getByRole("button", { name: "All apps", exact: true }).tap();
  await page
    .getByRole("dialog", { name: "Apps", exact: true })
    .getByRole("link", { name: "Settings", exact: true })
    .tap();
  await expect(page).toHaveURL(/\/settings\/user\/?$/);
  await navigation.getByRole("link", { name: /^Tasks(?:,|$)/ }).tap();
  await expect(page).toHaveURL(/\/tasks\/?\?/);
  expect(new URL(page.url()).searchParams.get("workspaceId")).toBe(actors.sender.organizationId);
  await expect(page.getByRole("region", { name: "Tasks application", exact: true })).toBeVisible();
});

test("switching phone app tabs preserves the chat draft", async ({ actors, client }) => {
  const channel = await conversation(actors.sender);
  const user = await client(actors.sender);
  const { page } = user;
  await visit(user, channel.id);
  const editor = page.getByRole("textbox", { name: /^Message / });
  await editor.fill("Keep this draft while I check the tasks.");
  const navigation = page.getByRole("navigation", { name: "Apps", exact: true });
  const chatTab = navigation.getByRole("link", { name: /^Chat(?:,|$)/ });
  const tasksTab = navigation.getByRole("link", { name: /^Tasks(?:,|$)/ });
  await tasksTab.tap();
  await expect(page.getByRole("region", { name: "Tasks application", exact: true })).toBeVisible();
  await chatTab.tap();
  await expect(page).toHaveURL(new RegExp(`conversationId=${channel.id}`));
  await expect(editor).toHaveText("Keep this draft while I check the tasks.");
});
