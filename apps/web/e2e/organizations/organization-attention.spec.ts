import { provisionWorkspaceSession } from "../../../server/integration/test-support/organizations";
import { inviteMember, post, test, visit } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { expect } from "@playwright/test";

test("workspace attention points to unread work elsewhere and the menu fits names up to a limit", async ({
  account,
  actors,
  client,
  freshSession,
}) => {
  test.setTimeout(45_000);
  const unreadOrganizationId = account.organizationId;
  const rename = async (name: string) => {
    const response = await account.request.post("/api/auth/organization/update", {
      data: { organizationId: unreadOrganizationId, data: { name } },
    });
    expect(response.ok()).toBe(true);
  };
  await rename("Northstar");
  const teammate = await freshSession(actors.sender);
  const invitation = await inviteMember(account, teammate.email);
  const accepted = await teammate.request.post("/api/auth/organization/accept-invitation", {
    data: { invitationId: invitation.id },
  });
  expect(accepted.ok()).toBe(true);
  const activated = await teammate.request.post("/api/auth/organization/set-active", {
    data: { organizationId: unreadOrganizationId },
  });
  expect(activated.ok()).toBe(true);
  const sender = { ...teammate, organizationId: unreadOrganizationId };
  const dm = await post<{ id: string }>(sender, "messaging/conversations", {
    kind: "dm",
    emails: [account.email],
  });
  await post(sender, "messaging/messages", {
    conversationId: dm.id,
    body: "Please review the launch plan",
  });
  await post(sender, "messaging/messages", {
    conversationId: dm.id,
    body: "The updated timeline is ready",
  });
  const current = await provisionWorkspaceSession(
    account.request,
    "Studio",
    `studio-${crypto.randomUUID()}`,
  );
  account.organizationId = current.id;
  account.state = await account.request.storageState();
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/settings/user");
  const trigger = page.getByRole("button", {
    name: "Switch workspace, current: Studio, unread activity in other workspaces",
    exact: true,
  });
  await expect(trigger).toBeVisible();
  await captureScreenshot(page, "organization-attention-dot");
  await trigger.click();
  const menu = page.getByRole("menu");
  await expect(
    menu.getByRole("menuitem", { name: "Northstar, 2 unread items", exact: true }),
  ).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Studio (current)", exact: true })).toBeVisible();
  const shortWidth = (await menu.boundingBox())!.width;
  await captureScreenshot(page, "organization-switcher-short-name");
  await page.keyboard.press("Escape");
  const names = [
    "Northstar Research and Development",
    "Northstar Research and Development International Operations and Partnerships",
  ];
  for (const [index, name] of names.entries()) {
    await rename(name);
    await page.reload();
    await trigger.click();
    await expect(
      menu.getByRole("menuitem", { name: `${name}, 2 unread items`, exact: true }),
    ).toBeVisible();
    const width = (await menu.boundingBox())!.width;
    expect(width).toBeGreaterThan(shortWidth);
    expect(width).toBeLessThanOrEqual(384);
    if (index === 1) {
      const label = menu.getByText(name, { exact: true });
      expect(
        await label.evaluate((element) => element.scrollWidth > element.clientWidth),
        "Names beyond the width cap are truncated",
      ).toBe(true);
    }
    await captureScreenshot(
      page,
      index === 0 ? "organization-switcher-medium-name" : "organization-switcher-long-name",
    );
    await page.keyboard.press("Escape");
  }
  await trigger.click();
  await menu.getByRole("menuitem", { name: `${names[1]}, 2 unread items`, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`workspaceId=${unreadOrganizationId}`));
  await expect(
    page.getByRole("button", { name: /unread activity in other workspaces/ }),
  ).toHaveCount(0);
  await page.getByRole("link", { name: "Messages", exact: true }).click();
  await page.goto(`/messages?workspaceId=${unreadOrganizationId}&conversationId=${dm.id}`);
  await expect(page.getByText("The updated timeline is ready", { exact: true })).toBeVisible();
  const activeTrigger = page.getByRole("button", {
    name: `Switch workspace, current: ${names[1]}`,
    exact: true,
  });
  await activeTrigger.click();
  await expect(
    menu.getByRole("menuitem", { name: `${names[1]} (current)`, exact: true }),
  ).toBeVisible();
  await expect(menu.getByLabel("2 unread items", { exact: true })).toHaveCount(0);
});
