import { managedConnections, visitManagedConnections } from "../../test-support/agents/managed-mcp";
import { test, type Actor } from "../../test-support/fixtures";
import { expect, type Page } from "@playwright/test";

test("Google sign-in uses the displayed server callback and only the selected services", async ({
  account,
  client,
}) => {
  const user = await client(account);
  const { page } = user;
  await visitManagedConnections(user);
  await page.getByRole("button", { name: "Browse catalog" }).click();
  await page.getByRole("button", { name: /^Google Workspace/ }).click();
  const form = page.getByRole("dialog", { name: "New Google Workspace connection" });
  await form.getByRole("checkbox", { name: "Drive" }).uncheck();
  await form.getByRole("checkbox", { name: "Sheets" }).check();
  const callback = await form.getByLabel("Redirect URI", { exact: true }).inputValue();
  const secret = `secret-${crypto.randomUUID()}`;
  await form.getByLabel("Google OAuth client ID").fill("test-client.apps.googleusercontent.com");
  await form.getByLabel("Google OAuth client secret").fill(secret);
  await form.getByRole("button", { name: "Create connection" }).click();
  const handoff = page.getByRole("link", { name: "Continue in your browser" });
  const url = await handoff.getAttribute("href");
  if (!url) throw new Error("Missing Google sign-in URL");
  // Stop at the Substrate redirect. The browser never contacts Google.
  const start = await page.request.get(url, { maxRedirects: 0 });
  expect(start.status()).toBe(302);
  const target = new URL(start.headers().location!);
  expect(target.origin).toBe("https://accounts.google.com");
  expect(target.searchParams.get("redirect_uri")).toBe(callback);
  expect(target.searchParams.get("scope")).toBe(
    "https://www.googleapis.com/auth/spreadsheets.readonly",
  );
  expect(target.href).not.toContain(secret);
  const saved = await managedConnections(account);
  expect(saved.connections).toMatchObject([
    { name: "Google Workspace", connected: false, agentIds: [] },
  ]);
  expect(JSON.stringify(saved)).not.toContain(secret);
});

async function installGitHub(page: Page, actor: Actor, tier: "personal" | "workspace") {
  await page.getByRole("button", { name: "Browse catalog", exact: true }).click();
  const catalog = page.getByRole("dialog", { name: `Add a ${tier} connection`, exact: true });
  await catalog
    .getByRole("listitem")
    .filter({ has: page.getByText("GitHub", { exact: true }) })
    .getByRole("button")
    .click();
  const form = page.getByRole("dialog", { name: "New GitHub connection", exact: true });
  await form
    .getByLabel("Personal access token", { exact: true })
    .fill(`catalog-${crypto.randomUUID()}`);
  await form.getByRole("button", { name: "Create connection", exact: true }).click();
  await expect(form).toHaveCount(0);
  const tools = page.getByRole("dialog", { name: "Read tools on GitHub", exact: true });
  for (const tool of ["search", "read_record", "hidden_read"]) {
    await expect(tools.getByRole("checkbox", { name: tool, exact: true })).not.toBeChecked();
  }
  await expect(tools.getByRole("checkbox", { name: "mutate_record", exact: true })).toHaveCount(0);
  expect(
    (await managedConnections(actor)).connections.find(
      (entry) => entry.tier === tier && entry.name === "GitHub",
    ),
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
  const owner = await client(actors.sender);
  await visitManagedConnections(owner, "workspace");
  const workspaceTools = await installGitHub(owner.page, actors.sender, "workspace");
  await workspaceTools.getByRole("button", { name: "Cancel", exact: true }).click();
  await owner.page.getByRole("tab", { name: "Personal", exact: true }).click();
  const personalTools = await installGitHub(owner.page, actors.sender, "personal");
  await personalTools.getByRole("checkbox", { name: "search", exact: true }).check();
  await personalTools.getByRole("checkbox", { name: "read_record", exact: true }).check();
  await personalTools.getByRole("button", { name: "Save", exact: true }).click();
  await expect(personalTools).toHaveCount(0);
  const { connections } = await managedConnections(actors.sender);
  const shared = connections.find((connection) => connection.tier === "workspace");
  const personal = connections.find((connection) => connection.tier === "personal");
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
  await expect(configured.getByText("GitHub", { exact: true })).toHaveCount(1);
  await configured.getByRole("button", { name: "Tools for GitHub", exact: true }).click();
  const savedTools = owner.page.getByRole("dialog", {
    name: "Read tools on GitHub",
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
  await visitManagedConnections(member, "workspace");
  await expect(member.page.getByText("GitHub", { exact: true })).toBeVisible();
  expect((await managedConnections(actors.member)).connections.map((entry) => entry.id)).toEqual([
    shared?.id,
  ]);
  await member.page.getByRole("tab", { name: "Personal", exact: true }).click();
  await expect(member.page.getByText("GitHub", { exact: true })).toHaveCount(0);
});
