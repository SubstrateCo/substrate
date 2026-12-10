import { conversation, post, test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test.use({
  launchOptions: {
    args: ["--blink-settings=availableHoverTypes=0,primaryHoverType=0"],
  },
});

test("message replies remain reachable when startup reports no hover support", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender, [actors.member.email]);
  await post(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    body: "Reply without restarting",
  });
  const viewer = await client(actors.member);
  await visit(viewer, channel.id);
  const { page } = viewer;
  expect(await page.evaluate(() => matchMedia("(hover: hover)").matches)).toBe(false);
  const row = page.getByRole("article").filter({ hasText: "Reply without restarting" });
  const toolbar = row.getByRole("group", { name: "Message actions", exact: true });
  await page.mouse.move(0, 0);
  await expect(toolbar).toHaveCSS("opacity", "0");
  await row.hover();
  await expect(toolbar).toHaveCSS("opacity", "1");
  await row.getByRole("button", { name: "Reply in thread", exact: true }).click();
  await expect(
    page
      .getByRole("complementary", { name: "Thread", exact: true })
      .getByRole("textbox", { name: "Reply in thread", exact: true }),
  ).toBeVisible();
});
