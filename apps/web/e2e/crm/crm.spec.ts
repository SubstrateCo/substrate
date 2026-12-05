import type { CompanyWrite, ContactWrite } from "@substrate/contracts/contacts/input";
import type { InteractionWrite } from "@substrate/contracts/context/interactions";
import type { CrmWrite } from "@substrate/contracts/crm/input";
import type { ServiceResult } from "@substrate/contracts/result";

import { result } from "../../../server/integration/test-support/api";
import {
  createCrm,
  readCrm,
  recordMutationPath,
} from "../../../server/integration/test-support/crm";
import { selectCrmOption } from "../test-support/crm";
import { conversation, post, visit } from "../test-support/fixtures";
import { test } from "../test-support/workspace-fixtures";
import { expect, type Locator, type Page } from "@playwright/test";

async function submitCrm(
  page: Page,
  action: (CrmWrite | CompanyWrite | ContactWrite | InteractionWrite)["action"],
  button: Locator,
) {
  const response = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === recordMutationPath(action) &&
      response.request().method() === "POST" &&
      response.request().postDataJSON()?.action === action,
  );
  await button.click();
  const saved = await response;
  expect(saved.ok(), `${action} is saved by the real API`).toBe(true);
  const body: ServiceResult<{ entityId: string }> = await saved.json();
  if (!body.success) throw new Error(body.error.message);
  return body.data;
}

test("a deal creates a follow-up task and opens a message linked to it", async ({
  account,
  client,
}) => {
  const user = await client(account);
  const { page } = user;
  const stages = await result<{ id: string }[]>(await readCrm(account, "pipeline"));
  // The deal is built through the API; the first test covers creating it in the UI.
  const customer = await createCrm(account, { action: "createCompany", name: "Northstar Labs" });
  const contact = await createCrm(account, {
    action: "createContact",
    displayName: "Jordan Lee",
  });
  const deal = await createCrm(account, {
    action: "createDeal",
    title: "Northstar workspace rollout",
    companyEntityId: customer.entityId,
    contactEntityIds: [contact.entityId],
    primaryContactEntityId: contact.entityId,
    stageId: stages[1]!.id,
    amount: "48000",
    currency: "USD",
  });
  await visit(user, undefined, "/crm", { section: "deals", recordId: deal.entityId });
  const project = await post<{ id: string }>(account, "tasks/mutations", {
    action: "createProject",
    organizationId: account.organizationId,
    name: "Customer rollout",
  });
  await page.getByRole("button", { name: "New follow-up", exact: true }).click();
  const followUp = page.getByRole("dialog", { name: "New follow-up", exact: true });
  await followUp.getByLabel("Title", { exact: true }).fill("Send the rollout plan");
  await selectCrmOption(page, "Project", "Customer rollout");
  await followUp.getByRole("checkbox", { name: /I approve sharing/ }).check();
  await submitCrm(
    page,
    "createFollowUp",
    followUp.getByRole("button", { name: "Create follow-up", exact: true }),
  );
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
  await linkDialog.getByRole("option", { name: /Northstar workspace rollout/ }).click();
  await page.keyboard.press("Escape");
  await linkDialog.getByRole("button", { name: "Link item", exact: true }).click();
  await expect(linkDialog).toHaveCount(0);
  await visit(user, undefined, "/crm", { section: "deals", recordId: deal.entityId });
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
