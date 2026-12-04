import { conversation, test } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });

test("phone settings lists keep every role control and action on screen", async ({
  account,
  client,
}) => {
  const channel = await conversation(account);
  const { page } = await client(account);
  const onScreen = async (name: string, label: RegExp | string) => {
    const control = page.getByRole("button", { name: label }).first();
    await expect(control, `${name}: ${String(label)} is visible`).toBeInViewport({ ratio: 1 });
  };

  await page.goto(`/settings/organization/members?workspaceId=${account.organizationId}`);
  const members = page.getByRole("list", { name: "Members", exact: true });
  await expect(members.getByText("Owner", { exact: true })).toBeInViewport({ ratio: 1 });

  await page.goto(`/settings/organization/conversations?workspaceId=${account.organizationId}`);
  await expect(page.getByRole("button", { name: `Add people to ${channel.name}` })).toHaveCount(0);
  await onScreen("Conversations", "Conversation actions");
  await onScreen("Conversations", /^View 1 member/);
  await page.getByRole("button", { name: "Conversation actions", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Change owner", exact: true })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Delete channel", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});
