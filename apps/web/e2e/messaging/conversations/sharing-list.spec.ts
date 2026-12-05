import { acceptCollaboration, post, test, visit } from "../../test-support/fixtures";
import { expect, type Page } from "@playwright/test";

function sharedRow(page: Page, text: string) {
  return page
    .getByRole("table", { name: "Shared conversations", exact: true })
    .getByRole("row")
    .filter({ hasText: text });
}

test("a partner admin sees a shared group they cannot open without its members' names", async ({
  account,
  actors,
  client,
}) => {
  const group = await post<{ id: string }>(account, "messaging/conversations", {
    kind: "group",
    emails: [actors.member.email, actors.partner.email],
    shareHistory: true,
  });
  await acceptCollaboration(actors.member, group.id);
  await acceptCollaboration(actors.partner, group.id);
  const admin = await client(actors.sender);
  await visit(admin, undefined, "/settings/organization/sharing", {
    collaborationTab: "conversations",
  });
  const row = sharedRow(admin.page, account.organizationName);
  await expect(row.getByText("A conversation you can’t open", { exact: true })).toBeVisible();
  await expect(row.getByText("Connected", { exact: true })).toBeVisible();
  await expect(row).not.toContainText(actors.member.name);
  await expect(row).not.toContainText(actors.partner.name);
  await row
    .getByRole("button", { name: "Manage sharing for a conversation you can’t open", exact: true })
    .click();
  await expect(
    admin.page.getByRole("dialog", {
      name: "External collaboration for a conversation you can’t open",
      exact: true,
    }),
  ).toBeVisible();
});
