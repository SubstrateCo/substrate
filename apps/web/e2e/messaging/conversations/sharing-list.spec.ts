import { conversation, post, test, visit } from "../../test-support/fixtures";
import { expect, type Page } from "@playwright/test";

function sharedRow(page: Page, text: string) {
  return page
    .getByRole("table", { name: "Shared channels", exact: true })
    .getByRole("row")
    .filter({ hasText: text });
}

test("a partner admin sees a shared channel they cannot open without its name or members' names", async ({
  account,
  actors,
  client,
}) => {
  const c = await conversation(account);
  const connection = await post<{ id: string }>(account, "connections/invite", {
    email: actors.sender.email,
  });
  const connected = await actors.sender.request.post("/api/v1/messaging/sharing/accept", {
    data: { invitationId: connection.id, organizationId: actors.sender.organizationId },
  });
  expect(connected.ok(), await connected.text()).toBe(true);
  await post(account, "messaging/sharing/organization", {
    conversationId: c.id,
    partnerOrganizationId: actors.sender.organizationId,
  });
  const added = await account.request.post("/api/v1/messaging/members", {
    data: {
      organizationId: account.organizationId,
      conversationId: c.id,
      emails: [actors.member.email],
    },
  });
  expect(added.ok(), await added.text()).toBe(true);
  const admin = await client(actors.sender);
  await visit(admin, undefined, "/settings/organization/sharing", {
    collaborationTab: "conversations",
  });
  const row = sharedRow(admin.page, account.organizationName);
  await expect(row.getByText("A channel you can’t open", { exact: true })).toBeVisible();
  await expect(row.getByText("Shared", { exact: true })).toBeVisible();
  await expect(row).not.toContainText(c.name);
  await expect(row).not.toContainText(actors.member.name);
  await row
    .getByRole("button", { name: "Manage sharing for a channel you can’t open", exact: true })
    .click();
  await expect(
    admin.page.getByRole("dialog", {
      name: "Sharing for a channel you can’t open",
      exact: true,
    }),
  ).toBeVisible();
});
