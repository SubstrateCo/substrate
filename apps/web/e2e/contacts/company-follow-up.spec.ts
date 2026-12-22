import { createContactRecord } from "../../../server/integration/test-support/contacts";
import { conversation, post, visit } from "../test-support/fixtures";
import { test } from "../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

test("a company creates a follow-up task and opens a message linked to it", async ({
  account,
  client,
}) => {
  const user = await client(account);
  const { page } = user;
  const customer = await createContactRecord(account, {
    action: "createCompany",
    name: "Northstar Labs",
  });
  await visit(user, undefined, "/contacts", { section: "companies", recordId: customer.entityId });
  const project = await post<{ id: string }>(account, "tasks/mutations", {
    action: "createProject",
    organizationId: account.organizationId,
    name: "Customer rollout",
  });
  await page.getByRole("button", { name: "New follow-up", exact: true }).click();
  const followUp = page.getByRole("dialog", { name: "New follow-up", exact: true });
  await followUp.getByLabel("Title", { exact: true }).fill("Send the rollout plan");
  await followUp.getByRole("combobox", { name: "Project", exact: true }).click();
  await page.getByRole("option", { name: "Customer rollout", exact: true }).click();
  await followUp.getByRole("checkbox", { name: /I approve sharing/ }).check();
  await followUp.getByRole("button", { name: "Create follow-up", exact: true }).click();
  const taskLink = page
    .getByRole("region", { name: "Follow-ups", exact: true })
    .getByRole("link", { name: /Send the rollout plan/ });
  await expect(taskLink).toHaveAttribute("href", new RegExp(`projectId=${project.id}`));
  await taskLink.click();
  await expect(
    page
      .getByRole("region", { name: "Task details", exact: true })
      .getByRole("heading", { name: "Send the rollout plan", exact: true }),
  ).toBeVisible();

  const channel = await conversation(account);
  const message = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: channel.id,
    body: "Review the Northstar rollout before kickoff.",
  });
  await visit(user, channel.id);
  const article = page
    .getByRole("article")
    .filter({ hasText: "Review the Northstar rollout before kickoff." });
  await article.getByRole("button", { name: "More message actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Link records", exact: true }).click();
  const linkDialog = page.getByRole("dialog", { name: "Link existing records", exact: true });
  await linkDialog.getByRole("combobox", { name: "Records", exact: true }).click();
  await linkDialog.getByPlaceholder("Search records", { exact: true }).fill("Northstar");
  await linkDialog.getByRole("option", { name: /Northstar Labs/ }).click();
  await page.keyboard.press("Escape");
  await linkDialog.getByRole("button", { name: "Link item", exact: true }).click();
  await expect(linkDialog).toHaveCount(0);
  await visit(user, undefined, "/contacts", { section: "companies", recordId: customer.entityId });
  const discussion = page
    .getByRole("region", { name: "Related discussions", exact: true })
    .locator(`a[href*="messageId=${message.id}"]`);
  await expect(discussion).toBeVisible();
  await discussion.click();
  await expect(
    page
      .getByRole("complementary", { name: "Thread", exact: true })
      .getByText("Review the Northstar rollout before kickoff.", { exact: true }),
  ).toBeVisible();
});
