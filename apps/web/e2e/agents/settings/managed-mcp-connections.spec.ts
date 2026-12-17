import { provisionWorkspaceSession } from "../../../../server/integration/test-support/organizations";
import { createAgent } from "../../test-support/agents/agent-work";
import {
  createManagedConnection,
  managedConnections,
  visitManagedConnections,
} from "../../test-support/agents/managed-mcp";
import { test } from "../../test-support/fixtures";
import { expect, type Page } from "@playwright/test";

const connectionRow = (page: Page, name: string) =>
  page.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });

test("saved credentials are never returned to the renderer when rotated or deleted", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account);
  const original = `original-${crypto.randomUUID()}`;
  const replacement = `replacement-${crypto.randomUUID()}`;
  const name = `Write-only credential ${crypto.randomUUID()}`;
  const user = await client(account);
  const { page } = user;
  await visitManagedConnections(user, agent.id);
  await page.getByRole("button", { name: "Add custom", exact: true }).click();
  const create = page.getByRole("dialog", { name: "New remote connection", exact: true });
  await create.getByLabel("Name", { exact: true }).fill(name);
  await create.getByLabel("HTTPS endpoint", { exact: true }).fill("https://mcp.example.test/mcp");
  await create.getByRole("combobox", { name: "Authentication", exact: true }).click();
  await page.getByRole("option", { name: "Bearer token", exact: true }).click();
  await create.getByLabel("Secret", { exact: true }).fill(original);
  const creation = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.replace(/\/$/, "") === "/api/v1/mcp-connections" &&
      response.request().method() === "POST",
  );
  await create.getByRole("button", { name: "Create connection", exact: true }).click();
  const created = await creation;
  expect(created.ok()).toBe(true);
  expect(await created.text()).not.toContain(original);
  await expect(create).toHaveCount(0);
  const connection = (await managedConnections(account)).connections.find(
    (entry) => entry.name === name,
  );
  if (!connection) throw new Error("The connection created in the UI was not saved.");
  expect(JSON.stringify(connection)).not.toContain(original);
  const tools = page.getByRole("dialog", { name: `Read tools on ${name}`, exact: true });
  await expect(tools.getByRole("checkbox", { name: "search", exact: true })).not.toBeChecked();
  expect(connection.tools).toEqual([]);
  await tools.getByRole("button", { name: "Cancel", exact: true }).click();
  const row = connectionRow(page, connection.name);
  await row
    .getByRole("button", { name: `Rotate credential for ${connection.name}`, exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Rotate credential", exact: true });
  const secret = dialog.getByLabel("Secret", { exact: true });
  await expect(secret).toHaveAttribute("type", "password");
  await expect(secret).toHaveValue("");
  await secret.fill(replacement);
  const rotation = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `/api/v1/mcp-connections/${connection.id}/rotate` &&
      response.request().method() === "POST",
  );
  await dialog.getByRole("button", { name: "Rotate credential", exact: true }).click();
  const rotated = await rotation;
  expect(rotated.ok()).toBe(true);
  expect(await rotated.text()).not.toContain(replacement);
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await page.getByRole("tab", { name: "Personal", exact: true }).click();
  await row
    .getByRole("button", { name: `Rotate credential for ${connection.name}`, exact: true })
    .click();
  await expect(secret).toHaveValue("");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  const metadata = JSON.stringify(await managedConnections(account));
  expect(metadata).not.toContain(original);
  expect(metadata).not.toContain(replacement);
  await row.getByRole("button", { name: `Delete ${connection.name}`, exact: true }).click();
  const remove = page.getByRole("dialog", { name: `Delete ${connection.name}?`, exact: true });
  await remove.getByRole("button", { name: "Delete connection", exact: true }).click();
  await expect(remove).toHaveCount(0);
  await expect(row).toHaveCount(0);
  await page.reload();
  await page.getByRole("tab", { name: "Personal", exact: true }).click();
  await expect(page.getByRole("button", { name: "Add custom", exact: true })).toBeEnabled();
  await expect(row).toHaveCount(0);
  expect(
    (await managedConnections(account)).connections.find((entry) => entry.id === connection.id),
  ).toBeUndefined();
});

test("workspace members cannot see or manage another member's personal connections", async ({
  actors,
  client,
}) => {
  const ownerAgent = await createAgent(actors.sender);
  const memberAgent = await createAgent(actors.member);
  const shared = await createManagedConnection(actors.sender, {
    tier: "workspace",
    tools: ["search"],
  });
  const ownerPrivate = await createManagedConnection(actors.sender);
  const memberPrivate = await createManagedConnection(actors.member);
  const owner = await client(actors.sender);
  const member = await client(actors.member);
  await visitManagedConnections(owner, ownerAgent.id);
  await expect(connectionRow(owner.page, ownerPrivate.name)).toBeVisible();
  await expect(connectionRow(owner.page, memberPrivate.name)).toHaveCount(0);
  await visitManagedConnections(member, memberAgent.id);
  await expect(connectionRow(member.page, memberPrivate.name)).toBeVisible();
  await expect(connectionRow(member.page, ownerPrivate.name)).toHaveCount(0);
  await member.page.getByRole("tab", { name: "Workspace", exact: true }).click();
  const sharedRow = connectionRow(member.page, shared.name);
  await expect(sharedRow).toBeVisible();
  await expect(
    sharedRow.getByRole("button", { name: `Attach ${shared.name}`, exact: true }),
  ).toBeEnabled();
  await expect(
    sharedRow.getByRole("button", { name: `Delete ${shared.name}`, exact: true }),
  ).toHaveCount(0);
  await expect(
    sharedRow.getByRole("button", { name: `Rotate credential for ${shared.name}`, exact: true }),
  ).toHaveCount(0);
  await expect(member.page.getByRole("button", { name: "Add custom", exact: true })).toHaveCount(0);
});

test("editing tools and unassigning a connection preserves other agents' assignments", async ({
  account,
  client,
}) => {
  const first = await createAgent(account);
  const second = await createAgent(account);
  const connection = await createManagedConnection(account, { tools: ["search"] });
  const firstClient = await client(account);
  const secondClient = await client(account);
  await visitManagedConnections(firstClient, first.id);
  await connectionRow(firstClient.page, connection.name)
    .getByRole("button", { name: `Attach ${connection.name}`, exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await managedConnections(account)).connections.find((entry) => entry.id === connection.id)
          ?.agentIds,
    )
    .toEqual([first.id]);
  await visitManagedConnections(secondClient, second.id);
  await connectionRow(secondClient.page, connection.name)
    .getByRole("button", { name: `Attach ${connection.name}`, exact: true })
    .click();
  await expect
    .poll(async () =>
      (await managedConnections(account)).connections
        .find((entry) => entry.id === connection.id)
        ?.agentIds.toSorted(),
    )
    .toEqual([first.id, second.id].toSorted());
  await firstClient.page.reload();
  await firstClient.page.getByRole("tab", { name: "Personal", exact: true }).click();
  await connectionRow(firstClient.page, connection.name)
    .getByRole("button", { name: `Tools for ${connection.name}`, exact: true })
    .click();
  const tools = firstClient.page.getByRole("dialog", {
    name: `Read tools on ${connection.name}`,
    exact: true,
  });
  await tools.getByRole("checkbox", { name: "read_record", exact: true }).check();
  await tools.getByRole("button", { name: "Save", exact: true }).click();
  const expansion = firstClient.page.getByRole("dialog", {
    name: "Expand access for all attached agents?",
    exact: true,
  });
  await expansion.getByRole("button", { name: "Allow tools", exact: true }).click();
  await expect(expansion).toHaveCount(0);
  const updated = (await managedConnections(account)).connections.find(
    (entry) => entry.id === connection.id,
  );
  expect(updated?.tools.toSorted()).toEqual(["read_record", "search"]);
  expect(updated?.agentIds.toSorted()).toEqual([first.id, second.id].toSorted());
  await connectionRow(firstClient.page, connection.name)
    .getByRole("button", { name: `Detach ${connection.name}`, exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await managedConnections(account)).connections.find((entry) => entry.id === connection.id)
          ?.agentIds,
    )
    .toEqual([second.id]);
  await secondClient.page.reload();
  await secondClient.page.getByRole("tab", { name: "Personal", exact: true }).click();
  await expect(
    connectionRow(secondClient.page, connection.name).getByRole("button", {
      name: `Detach ${connection.name}`,
      exact: true,
    }),
  ).toBeVisible();
});

test("switching workspaces cannot reuse the previous workspace's personal catalog", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account);
  const first = await createManagedConnection(account);
  const firstOrganizationId = account.organizationId;
  const secondName = `Other workspace ${crypto.randomUUID()}`;
  const secondOrganization = await provisionWorkspaceSession(
    account.request,
    secondName,
    `mcp-${crypto.randomUUID()}`,
  );
  account.organizationId = secondOrganization.id;
  const secondAgent = await createAgent(account);
  const second = await createManagedConnection(account);
  const activated = await account.request.post("/api/auth/organization/set-active", {
    data: { organizationId: firstOrganizationId },
  });
  expect(activated.ok()).toBe(true);
  account.organizationId = firstOrganizationId;
  account.state = await account.request.storageState();
  const user = await client(account);
  const { page } = user;
  await visitManagedConnections(user, agent.id);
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
  await page.getByRole("link", { name: secondAgent.name, exact: true }).click();
  await page.getByRole("tab", { name: "Settings", exact: true }).click();
  await page
    .getByRole("region", { name: "Agent settings", exact: true })
    .getByRole("link", { name: "MCP connections", exact: true })
    .click();
  await page.getByRole("tab", { name: "Personal", exact: true }).click();
  await expect(connectionRow(page, second.name)).toBeVisible();
  await expect(connectionRow(page, first.name)).toHaveCount(0);
});
