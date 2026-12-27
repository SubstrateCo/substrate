import { provisionWorkspaceSession } from "../../../../server/integration/test-support/organizations";
import {
  createManagedConnection,
  visitManagedConnections,
} from "../../test-support/agents/managed-mcp";
import { test } from "../../test-support/fixtures";
import { expect, type Page } from "@playwright/test";

const connectionRow = (page: Page, name: string) =>
  page.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });

test("switching workspaces cannot reuse the previous workspace's personal catalog", async ({
  account,
  client,
}) => {
  const first = await createManagedConnection(account);
  const firstOrganizationId = account.organizationId;
  const secondName = `Other workspace ${crypto.randomUUID()}`;
  const secondOrganization = await provisionWorkspaceSession(
    account.request,
    secondName,
    `mcp-${crypto.randomUUID()}`,
  );
  account.organizationId = secondOrganization.id;
  const second = await createManagedConnection(account);
  const activated = await account.request.post("/api/auth/organization/set-active", {
    data: { organizationId: firstOrganizationId },
  });
  expect(activated.ok()).toBe(true);
  account.organizationId = firstOrganizationId;
  account.state = await account.request.storageState();
  const user = await client(account);
  const { page } = user;
  await visitManagedConnections(user);
  await expect(connectionRow(page, first.name)).toBeVisible();
  await page
    .getByRole("button", {
      name: `Switch workspace, current: ${account.organizationName}`,
      exact: true,
    })
    .click();
  await page.getByRole("menuitem", { name: secondName, exact: true }).click();
  await expect(
    page.getByRole("button", { name: `Switch workspace, current: ${secondName}`, exact: true }),
  ).toBeVisible();
  await page
    .getByRole("navigation", { name: "Apps", exact: true })
    .getByRole("link", { name: /^Agents/ })
    .click();
  await page.getByRole("link", { name: "Connections", exact: true }).click();
  await page.getByRole("tab", { name: "Personal", exact: true }).click();
  await expect(connectionRow(page, second.name)).toBeVisible();
  await expect(connectionRow(page, first.name)).toHaveCount(0);
});
