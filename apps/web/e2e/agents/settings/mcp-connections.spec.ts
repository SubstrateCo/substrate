import type { McpConnectionView } from "@substrate/contracts/harness-runtime";
import type { HarnessAPI } from "@substrate/contracts/harness/ipc";

import { createAgent } from "../../test-support/agents/agent-work";
import { test, visit } from "../../test-support/fixtures";
import { captureScreenshot, capturingScreenshots } from "../../test-support/screenshots";
import { expect } from "@playwright/test";

declare global {
  interface Window {
    /** Exposed by the test to record sign-ins the page starts. */
    recordMcpSignIn?: (id: string) => Promise<void>;
  }
}

/** The icon a server names in its serverInfo, as the desktop stores it. */
const serverIcon = `data:image/svg+xml;base64,${Buffer.from(
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><rect width='24' height='24' rx='5' fill='#fff' stroke='#111' stroke-width='2'/><path d='M7 17V7l10 10V7' fill='none' stroke='#111' stroke-width='2.4' stroke-linejoin='round'/></svg>",
).toString("base64")}`;

/** A catalog logo, as the desktop downloads it. */
const catalogLogo = `data:image/svg+xml;base64,${Buffer.from(
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><circle cx='12' cy='12' r='10' fill='#5E6AD2'/></svg>",
).toString("base64")}`;

test("MCP connections are added from the catalog, signed in, tested and shared between agents", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account, "Ops partner");
  const user = await client(account);
  await user.page.setExtraHTTPHeaders({ "x-substrate-installation": agent.installationId });
  const signIns: string[] = [];
  await user.page.exposeFunction("recordMcpSignIn", (id: string) => {
    signIns.push(id);
  });
  // Browser-only native boundary fixture. The vault, OAuth and the harness proxy are covered by
  // desktop and runtime tests; this checks the renderer workflow against the bridge contract.
  await user.page.addInitScript(
    ({ organizationId, agentId, notionIcon, logo }) => {
      const views: McpConnectionView[] = [
        {
          connection: {
            id: "notion",
            name: "Notion",
            catalogId: "notion",
            transport: "http",
            url: "https://mcp.notion.com/mcp",
            headers: {},
            secretHeaders: [],
            auth: { type: "oauth" },
          },
          storedSecrets: [],
          signIn: "signed-in",
          agentIds: [agentId],
          icon: notionIcon,
          updatedAt: 1,
        },
        {
          connection: {
            id: "files",
            name: "Local files",
            transport: "stdio",
            command: "npx",
            args: ["-y", "@modelcontextprotocol/server-filesystem", "C:/work"],
            environment: {},
            secretEnvironment: [],
            auth: { type: "none" },
          },
          storedSecrets: [],
          signIn: "not-required",
          agentIds: [agentId],
          icon: null,
          updatedAt: 2,
        },
        {
          connection: {
            id: "github",
            name: "GitHub",
            catalogId: "github",
            transport: "http",
            url: "https://api.githubcopilot.com/mcp/",
            headers: {},
            secretHeaders: ["Authorization"],
            auth: { type: "none" },
          },
          storedSecrets: ["Authorization"],
          signIn: "not-required",
          agentIds: ["another-agent"],
          icon: null,
          updatedAt: 3,
        },
      ];
      const bridge = {
        synchronize: async () => ({ connected: true as const, organizationId }),
        scanConfiguration: async () => ({
          organizationId,
          agentId,
          harness: "opencode" as const,
          skills: [],
          mcpServers: [],
          workspace: null,
        }),
        onAuthChange: () => () => {},
        scanSkillPackages: async () => ({
          skills: [],
          updates: { frequency: "daily", lastAttemptAt: null, lastSuccessAt: null, error: null },
        }),
        mcp: {
          list: async () => structuredClone(views),
          // This workflow adds only catalog entries that sign in through the browser.
          save: async ({ connection, agentId: attach }) => {
            const id = connection.id ?? connection.name.toLowerCase();
            views.push({
              connection: {
                id,
                name: connection.name,
                catalogId: String(connection.catalogId),
                transport: "http",
                url: String(connection.url),
                headers: {},
                secretHeaders: [],
                auth: { type: "oauth" },
              },
              storedSecrets: [],
              signIn: "signed-out",
              agentIds: attach ? [attach] : [],
              icon: null,
              updatedAt: Date.now(),
            });
            return { id };
          },
          delete: async ({ id }) => {
            views.splice(
              views.findIndex((view) => view.connection.id === id),
              1,
            );
          },
          setAgent: async ({ connectionId, enabled }) => {
            const view = views.find((entry) => entry.connection.id === connectionId)!;
            view.agentIds = enabled
              ? [...view.agentIds, agentId]
              : view.agentIds.filter((entry) => entry !== agentId);
          },
          test: async () => ({
            status: "connected" as const,
            serverName: "notion-mcp",
            tools: [
              { name: "search", description: "Search pages and databases in the workspace." },
              { name: "fetch", description: "Read a page or database by its URL or ID." },
              { name: "create-pages", description: "Create one or more pages." },
              { name: "update-page", description: "Change a page's properties or content." },
            ],
          }),
          signIn: async ({ id }) => {
            await window.recordMcpSignIn?.(id);
            await new Promise((resolve) => setTimeout(resolve, 400));
            const view = views.find((entry) => entry.connection.id === id)!;
            view.signIn = "signed-in";
          },
          cancelSignIn: async () => {},
          signOut: async () => {},
          catalogLogos: async () => ({ github: logo, linear: logo }),
        },
      } satisfies Partial<HarnessAPI>;
      Object.defineProperty(window, "substrateHarness", { value: bridge });
    },
    {
      organizationId: account.organizationId,
      agentId: agent.id,
      notionIcon: serverIcon,
      logo: catalogLogo,
    },
  );
  await visit(user, undefined, "/agents", { agentId: agent.id, settings: "mcps" });
  const sheet = user.page.getByRole("region", { name: "Agent settings", exact: true });
  await expect(sheet.getByText("Local files", { exact: true })).toBeVisible();
  await expect(sheet.getByText("GitHub", { exact: true })).toBeVisible();
  // The server's own icon comes first. GitHub names none, so its catalog logo shows.
  await expect(sheet.locator(`img[src="${serverIcon}"]`)).toHaveCount(1);
  await expect(sheet.locator(`img[src="${catalogLogo}"]`)).toHaveCount(1);
  await captureScreenshot(user.page, "mcp-connections-desktop");

  // Another agent's connection is used here without setting it up again.
  await sheet.getByRole("button", { name: "Use GitHub", exact: true }).click();
  await expect(sheet.getByRole("button", { name: "Use GitHub", exact: true })).toHaveCount(0);

  await sheet.getByRole("button", { name: "Add connection", exact: true }).click();
  const add = user.page.getByRole("dialog", { name: "Add a connection", exact: true });
  await expect(add.getByRole("list", { name: "MCP servers" })).toBeVisible();
  // Entries not connected yet show the catalog's logo, not just an initial.
  await expect(
    add.getByRole("button", { name: /Linear/ }).locator(`img[src="${catalogLogo}"]`),
  ).toHaveCount(1);
  await captureScreenshot(user.page, "mcp-catalog-browse-desktop");
  await add.getByRole("searchbox", { name: "Search MCP servers" }).fill("slack");
  await add.getByRole("button", { name: /Slack/ }).click();
  const slack = user.page.getByRole("dialog", { name: "Add Slack", exact: true });
  await expect(slack.getByRole("textbox", { name: "Redirect URI" })).toHaveValue(
    "http://127.0.0.1:47627/oauth/callback",
  );
  await captureScreenshot(user.page, "mcp-catalog-setup-oauth-client");
  await slack.getByRole("button", { name: "Back", exact: true }).click();
  await add.getByRole("searchbox", { name: "Search MCP servers" }).fill("linear");
  await add.getByRole("button", { name: /Linear/ }).click();
  const linear = user.page.getByRole("dialog", { name: "Add Linear", exact: true });
  await captureScreenshot(user.page, "mcp-catalog-setup-oauth");
  await linear.getByRole("button", { name: "Add and sign in", exact: true }).click();
  await expect(user.page.getByRole("dialog", { name: "Sign in to Linear" })).toBeVisible();
  await captureScreenshot(user.page, "mcp-catalog-sign-in-waiting");
  await expect(user.page.getByRole("dialog", { name: /Linear/ })).toHaveCount(0);
  expect(signIns).toEqual(["linear"]);
  await expect(sheet.getByText("Linear", { exact: true })).toBeVisible();

  await sheet.getByRole("button", { name: "Actions for Notion", exact: true }).click();
  await user.page.getByRole("menuitem", { name: "Test connection" }).click();
  await expect(user.page.getByText("create-pages", { exact: true })).toBeVisible();
  await captureScreenshot(user.page, "mcp-connection-test");
  await user.page.keyboard.press("Escape");

  await sheet.getByRole("button", { name: "Add connection", exact: true }).click();
  await add.getByRole("button", { name: /Custom server/ }).click();
  const custom = user.page.getByRole("dialog", { name: "Add a custom server", exact: true });
  await expect(custom).toBeVisible();
  await captureScreenshot(user.page, "mcp-custom-server-stdio");
  await custom.getByRole("radio", { name: "Remote (HTTP)" }).click();
  await expect(custom.getByRole("radio", { name: "Remote (HTTP)" })).toBeChecked();
  if (capturingScreenshots) await captureScreenshot(user.page, "mcp-custom-server-remote");
  await user.page.keyboard.press("Escape");

  await user.page.setViewportSize({ width: 390, height: 900 });
  await expect(sheet.getByText("Local files", { exact: true })).toBeVisible();
  await captureScreenshot(user.page, "mcp-connections-narrow");
  await sheet.getByRole("button", { name: "Add connection", exact: true }).click();
  await expect(add.getByRole("list", { name: "MCP servers" })).toBeVisible();
  await captureScreenshot(user.page, "mcp-catalog-browse-narrow");
});
