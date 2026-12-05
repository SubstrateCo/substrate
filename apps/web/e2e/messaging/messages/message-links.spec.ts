import { conversation, send, test, visit } from "../../test-support/fixtures";
import { fixedLinkTitles } from "../../test-support/link-titles";
import { expect } from "@playwright/test";

test("sent URLs and bare domains stay clickable in conversations and thread replies", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender);
  const sender = await client(actors.sender);
  const { page } = sender;
  // A raw URL shows its page title; a bare domain keeps the text the sender wrote.
  await fixedLinkTitles(page, {
    "https://example.com/guide?q=one&view=all": "Example guide",
    "https://example.org/help": "Example help",
    "https://example.net/reply": "Example reply",
  });
  await visit(sender, channel.id);
  await send(page, "Read https://example.com/guide?q=one&view=all and example.org/help.");
  const message = page
    .getByRole("article")
    .filter({ hasText: "Read Example guide and example.org/help." });
  const full = message.getByRole("link", { name: "Example guide", exact: true });
  await expect(full).toHaveAttribute("href", "https://example.com/guide?q=one&view=all");
  await expect(full).toHaveAttribute("target", "_blank");
  await expect(full).toHaveAttribute("rel", "noopener noreferrer");
  await expect(
    message.getByRole("link", { name: "example.org/help", exact: true }),
  ).toHaveAttribute("href", "https://example.org/help");
  await expect(message.getByRole("link")).toHaveText(["Example guide", "example.org/help"]);
  await message.getByRole("button", { name: "Reply in thread", exact: true }).click();
  await send(page, "See example.net/reply and `example.edu/code`.", "Reply in thread");
  const thread = page.getByRole("complementary", { name: "Thread", exact: true });
  await expect(
    thread.getByRole("link", { name: "example.net/reply", exact: true }),
  ).toHaveAttribute("href", "https://example.net/reply");
  await expect(thread.getByRole("link", { name: "example.edu/code", exact: true })).toHaveCount(0);
  await expect(
    thread.getByRole("article").filter({ hasText: "See example.net/reply" }).getByRole("link"),
  ).toHaveText(["example.net/reply"]);
  await page.reload();
  await expect(
    thread.getByRole("link", { name: "example.net/reply", exact: true }),
  ).toHaveAttribute("href", "https://example.net/reply");
});
