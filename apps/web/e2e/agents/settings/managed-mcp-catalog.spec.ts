import { createAgent } from "../../test-support/agents/agent-work";
import { managedConnections, visitManagedConnections } from "../../test-support/agents/managed-mcp";
import { test } from "../../test-support/fixtures";
import { expect, type Page } from "@playwright/test";

async function installGitHub(page: Page, name: string) {
  await page.getByRole("button", { name: "Browse catalog", exact: true }).click();
  const catalog = page.getByRole("dialog", { name: "Browse MCP catalog", exact: true });
  await catalog.getByRole("searchbox", { name: "Search MCP servers", exact: true }).fill("GitHub");
  await expect(catalog.getByText("Exa", { exact: true })).toHaveCount(0);
  await catalog
    .getByRole("listitem")
    .filter({ has: page.getByText("GitHub", { exact: true }) })
    .getByRole("button")
    .click();
  const form = page.getByRole("dialog", { name: "New remote connection", exact: true });
  await expect(form.getByLabel("HTTPS endpoint", { exact: true })).toHaveValue(
    "https://api.githubcopilot.com/mcp/",
  );
  await form.getByLabel("Name", { exact: true }).fill(name);
  await form.getByLabel("Secret", { exact: true }).fill(`catalog-${crypto.randomUUID()}`);
  await form.getByLabel("Allowed tools", { exact: true }).fill("search_repositories");
  await form.getByRole("button", { name: "Create connection", exact: true }).click();
  await expect(form).toHaveCount(0);
}

test("installing a catalog entry in one scope does not publish its personal copy or enable either copy", async ({
  actors,
  client,
}) => {
  const ownerAgent = await createAgent(actors.sender);
  const memberAgent = await createAgent(actors.member);
  const owner = await client(actors.sender);
  const workspaceName = "Team code search";
  const personalName = "Private code search";
  await visitManagedConnections(owner, ownerAgent.id, "workspace");
  await installGitHub(owner.page, workspaceName);
  await owner.page.getByRole("tab", { name: "Personal", exact: true }).click();
  await installGitHub(owner.page, personalName);
  const { connections } = await managedConnections(actors.sender);
  const shared = connections.find((connection) => connection.name === workspaceName);
  const personal = connections.find((connection) => connection.name === personalName);
  expect(shared).toMatchObject({
    tier: "workspace",
    endpoint: "https://api.githubcopilot.com/mcp/",
    auth: "bearer",
    agentIds: [],
    tools: ["search_repositories"],
  });
  expect(personal).toMatchObject({
    tier: "personal",
    endpoint: "https://api.githubcopilot.com/mcp/",
    auth: "bearer",
    agentIds: [],
    tools: ["search_repositories"],
  });
  expect(shared?.id).not.toBe(personal?.id);
  await owner.page.reload();
  await owner.page.getByRole("tab", { name: "Personal", exact: true }).click();
  const configured = owner.page.getByRole("list", { name: "Configured connections", exact: true });
  await expect(configured.getByText(personalName, { exact: true })).toBeVisible();
  await expect(configured.getByText(workspaceName, { exact: true })).toHaveCount(0);
  const member = await client(actors.member);
  await visitManagedConnections(member, memberAgent.id, "workspace");
  await expect(member.page.getByText(workspaceName, { exact: true })).toBeVisible();
  await expect(member.page.getByText(personalName, { exact: true })).toHaveCount(0);
  await member.page.getByRole("tab", { name: "Personal", exact: true }).click();
  await expect(member.page.getByText(personalName, { exact: true })).toHaveCount(0);
});
