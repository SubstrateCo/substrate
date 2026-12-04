import { conversation, send, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test("sent URLs and bare domains stay clickable in conversations and thread replies", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender);
  const sender = await client(actors.sender);
  const { page } = sender;
  await visit(sender, channel.id);
  await send(page, "Read https://example.com/guide?q=one&view=all and example.org/help.");
  const message = page.getByRole("article").filter({ hasText: "Read https://example.com/guide" });
  const full = message.getByRole("link", {
    name: "https://example.com/guide?q=one&view=all",
    exact: true,
  });
  await expect(full).toHaveAttribute("href", "https://example.com/guide?q=one&view=all");
  await expect(full).toHaveAttribute("target", "_blank");
  await expect(full).toHaveAttribute("rel", "noopener noreferrer");
  await expect(
    message.getByRole("link", { name: "example.org/help", exact: true }),
  ).toHaveAttribute("href", "https://example.org/help");
  await message.getByRole("button", { name: "Reply in thread", exact: true }).click();
  await send(page, "See example.net/reply and `example.edu/code`.", "Reply in thread");
  const thread = page.getByRole("complementary", { name: "Thread", exact: true });
  await expect(
    thread.getByRole("link", { name: "example.net/reply", exact: true }),
  ).toHaveAttribute("href", "https://example.net/reply");
  await expect(thread.getByRole("link", { name: "example.edu/code", exact: true })).toHaveCount(0);
  await page.reload();
  await expect(
    thread.getByRole("link", { name: "example.net/reply", exact: true }),
  ).toHaveAttribute("href", "https://example.net/reply");
});
