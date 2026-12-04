import { conversation, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test("Messages reopens the last viewed conversation, and back and forward still step through each visit", async ({
  actors,
  client,
}) => {
  const [first, second] = await Promise.all([
    conversation(actors.sender),
    conversation(actors.sender),
  ]);
  const user = await client(actors.sender);
  const { page } = user;
  await visit(user);
  await expect(page).toHaveURL(/conversationId=/);
  const opened = new URL(page.url()).searchParams.get("conversationId");
  const target = opened === first.id ? second : first;
  // The private channel icon adds its own label to the link name.
  await page.getByRole("link", { name: new RegExp(target.name) }).click();
  const targetUrl = new RegExp(`conversationId=${target.id}`);
  await expect(page).toHaveURL(targetUrl);

  const apps = page.getByRole("navigation", { name: "Apps", exact: true });
  await apps.getByRole("link", { name: "Tasks", exact: true }).click();
  await expect(page).toHaveURL(/\/tasks/);
  await apps.getByRole("link", { name: /^Messages/ }).click();
  await expect(page).toHaveURL(targetUrl);

  // Reopening replaces the bare app URL, so history holds only the places the person saw.
  await page.goBack();
  await expect(page).toHaveURL(/\/tasks/);
  await page.goForward();
  await expect(page).toHaveURL(targetUrl);
  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(targetUrl);

  await visit(user);
  await expect(page).toHaveURL(targetUrl);
});

test("collapsed conversation sections stay collapsed after a reload", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender);
  const user = await client(actors.sender);
  const { page } = user;
  await visit(user, channel.id);
  const toggle = page
    .getByRole("region", { name: "Channels", exact: true })
    .getByRole("button", { name: /^Channels/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
});
