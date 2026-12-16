import { createAgent } from "../../test-support/agents/agent-work";
import { managedConnections, visitManagedConnections } from "../../test-support/agents/managed-mcp";
import { test, type Actor } from "../../test-support/fixtures";
import { expect, type Page } from "@playwright/test";

async function installGitHub(page: Page, actor: Actor, name: string) {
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
  await form.getByRole("button", { name: "Create connection", exact: true }).click();
  await expect(form).toHaveCount(0);
  const tools = page.getByRole("dialog", { name: `Read tools on ${name}`, exact: true });
  for (const tool of ["search", "read_record", "hidden_read"]) {
    await expect(tools.getByRole("checkbox", { name: tool, exact: true })).not.toBeChecked();
  }
  await expect(tools.getByRole("checkbox", { name: "mutate_record", exact: true })).toHaveCount(0);
  expect(
    (await managedConnections(actor)).connections.find((entry) => entry.name === name),
  ).toMatchObject({
    tools: [],
    agentIds: [],
  });
  return tools;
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
  const workspaceTools = await installGitHub(owner.page, actors.sender, workspaceName);
  await workspaceTools.getByRole("button", { name: "Cancel", exact: true }).click();
  await owner.page.getByRole("tab", { name: "Personal", exact: true }).click();
  const personalTools = await installGitHub(owner.page, actors.sender, personalName);
  await personalTools.getByRole("checkbox", { name: "search", exact: true }).check();
  await personalTools.getByRole("checkbox", { name: "read_record", exact: true }).check();
  await personalTools.getByRole("button", { name: "Save", exact: true }).click();
  await expect(personalTools).toHaveCount(0);
  const { connections } = await managedConnections(actors.sender);
  const shared = connections.find((connection) => connection.name === workspaceName);
  const personal = connections.find((connection) => connection.name === personalName);
  expect(shared).toMatchObject({
    tier: "workspace",
    endpoint: "https://api.githubcopilot.com/mcp/",
    auth: "bearer",
    agentIds: [],
    tools: [],
  });
  expect(personal).toMatchObject({
    tier: "personal",
    endpoint: "https://api.githubcopilot.com/mcp/",
    auth: "bearer",
    agentIds: [],
    tools: ["search", "read_record"],
  });
  expect(shared?.id).not.toBe(personal?.id);
  await owner.page.reload();
  await owner.page.getByRole("tab", { name: "Personal", exact: true }).click();
  const configured = owner.page.getByRole("list", { name: "Configured connections", exact: true });
  await expect(configured.getByText(personalName, { exact: true })).toBeVisible();
  await expect(configured.getByText(workspaceName, { exact: true })).toHaveCount(0);
  await configured.getByRole("button", { name: `Tools for ${personalName}`, exact: true }).click();
  const savedTools = owner.page.getByRole("dialog", {
    name: `Read tools on ${personalName}`,
    exact: true,
  });
  await expect(savedTools.getByRole("checkbox", { name: "search", exact: true })).toBeChecked();
  await expect(
    savedTools.getByRole("checkbox", { name: "read_record", exact: true }),
  ).toBeChecked();
  await expect(
    savedTools.getByRole("checkbox", { name: "hidden_read", exact: true }),
  ).not.toBeChecked();
  await expect(
    savedTools.getByRole("checkbox", { name: "mutate_record", exact: true }),
  ).toHaveCount(0);
  await savedTools.getByRole("button", { name: "Cancel", exact: true }).click();
  const member = await client(actors.member);
  await visitManagedConnections(member, memberAgent.id, "workspace");
  await expect(member.page.getByText(workspaceName, { exact: true })).toBeVisible();
  await expect(member.page.getByText(personalName, { exact: true })).toHaveCount(0);
  await member.page.getByRole("tab", { name: "Personal", exact: true }).click();
  await expect(member.page.getByText(personalName, { exact: true })).toHaveCount(0);
});
