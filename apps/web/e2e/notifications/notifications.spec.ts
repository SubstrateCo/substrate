import { conversation, post, test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("an access failure removes cached update previews instead of showing stale private content", async ({
  actors,
  account,
  client,
}) => {
  const channel = await conversation(actors.sender, [account.email], [account]);
  const root = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: channel.id,
    body: "Private review",
  });
  const body = "Private customer terms to review.";
  await post(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    threadId: root.id,
    body,
  });
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/notifications");
  await page.getByRole("tab", { name: "Updates", exact: true }).click();
  const list = page.getByRole("region", { name: "Notification activity" });
  await expect(list.getByText(body, { exact: true })).toBeVisible();
  await page.route("**/api/v1/context/notifications/groups?**", (route) =>
    route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({
        success: false,
        error: { code: "FORBIDDEN", message: "Access removed" },
      }),
    }),
  );
  await list.getByRole("button", { name: "Mark as read", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Updates unavailable", exact: true }),
  ).toBeVisible();
  await expect(page.getByText(body, { exact: true })).toHaveCount(0);
  await expect(list).toHaveCount(0);
});
