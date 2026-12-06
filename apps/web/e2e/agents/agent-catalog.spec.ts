import { createAgent } from "../test-support/agents/agent-work";
import { test, visit } from "../test-support/fixtures";
import { expect, type Page, type Route } from "@playwright/test";

const catalogPath = "**/api/v1/agents/list";
const sidebar = (page: Page) => page.getByRole("complementary", { name: "Agents", exact: true });
const agents = (page: Page) => sidebar(page).getByRole("region", { name: "Your agents" });

async function failCatalog(route: Route, status = 503) {
  await route.fulfill({
    status,
    json: {
      success: false,
      error: {
        code: status === 403 ? "FORBIDDEN" : "INTERNAL_ERROR",
        message: "Private diagnostic that must not be shown",
      },
    },
  });
}

test("the agent catalog stays usable while it loads, fails, recovers or is forbidden", async ({
  account,
  client,
}) => {
  // Four steps, each with a fresh page: about 14 s alone, so the 15 s default fails under load.
  test.setTimeout(30_000);
  // Each step opens its own page, so it starts with an empty query cache, cleared storage and no
  // route handlers from an earlier step.
  let user = await client(account);
  let page = user.page;
  const freshPage = async () => {
    user = await client(account);
    page = user.page;
  };

  await test.step("a missing selected agent is unavailable after a successful catalog load", async () => {
    await visit(user, undefined, "/agents", { agentId: crypto.randomUUID() });
    await expect(
      page.getByRole("heading", { name: "Agent unavailable", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("status", { name: /Loading agent/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
    await sidebar(page).getByRole("link", { name: "Needs you" }).click();
    await expect(page.getByRole("heading", { name: "Create your first agent" })).toBeVisible();
  });

  const agent = await createAgent(account);

  await test.step("a delayed catalog keeps Needs you usable and opens selected settings when loaded", async () => {
    await freshPage();
    const release = Promise.withResolvers<void>();
    await page.route(catalogPath, async (route) => {
      await release.promise;
      await route.continue();
    });
    try {
      await page.goto(`/agents?workspaceId=${account.organizationId}`);
      await expect(agents(page).getByRole("status", { name: "Loading agents" })).toBeVisible();
      await expect(agents(page).getByText("No agents yet")).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "Needs you", exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Nothing needs you" })).toBeVisible();
      await expect(sidebar(page).getByRole("link", { name: "Needs you" })).toBeEnabled();
      const search = new URLSearchParams({
        workspaceId: account.organizationId,
        agentId: agent.id,
        settings: "overview",
      });
      await page.goto(`/agents?${search}`);
      await expect(page.getByRole("status", { name: "Loading agent", exact: true })).toBeVisible();
      await expect(page.getByRole("region", { name: "Agent settings", exact: true })).toHaveCount(
        0,
      );
    } finally {
      release.resolve();
      await page.unrouteAll({ behavior: "wait" });
    }
    await expect(agents(page).getByRole("link", { name: agent.name })).toBeVisible();
    await expect(agents(page).getByRole("status", { name: "Loading agents" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Agent settings", exact: true })).toBeVisible();
    await expect(page.getByLabel("Agent name", { exact: true })).toHaveValue(agent.name);
  });

  await test.step("an initial catalog failure can be retried without blocking Needs you", async () => {
    await freshPage();
    let failing = true;
    await page.route(catalogPath, (route) => (failing ? failCatalog(route) : route.continue()));
    await page.goto(`/agents?workspaceId=${account.organizationId}`);
    await expect(agents(page).getByRole("alert")).toContainText("Couldn’t load agents");
    await expect(page.getByRole("heading", { name: "Needs you", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Nothing needs you" })).toBeVisible();
    await expect(agents(page).getByText("No agents yet")).toHaveCount(0);
    await expect(page.getByText("Private diagnostic that must not be shown")).toHaveCount(0);
    failing = false;
    await agents(page).getByRole("button", { name: "Try again" }).click();
    await expect(agents(page).getByRole("link", { name: agent.name })).toBeVisible();
    await expect(agents(page).getByRole("alert")).toHaveCount(0);
    await page.unrouteAll({ behavior: "wait" });
  });

  for (const status of [503, 403]) {
    await test.step(`cached catalog refetch ${status} ${status === 403 ? "redacts metadata" : "keeps agents usable and recovers"}`, async () => {
      await freshPage();
      await visit(user, undefined, "/agents", { agentId: agent.id });
      await expect(agents(page).getByRole("link", { name: agent.name })).toBeVisible();
      await expect(page.getByRole("button", { name: "Start conversation" })).toBeVisible();
      let failing = true;
      await page.route(catalogPath, (route) =>
        failing ? failCatalog(route, status) : route.continue(),
      );
      const changed = await account.request.post("/api/v1/agents/actors/save", {
        data: {
          id: agent.id,
          name: agent.name,
          instructions: `Updated for catalog refresh ${status}`,
          harness: "opencode",
          enabled: true,
        },
      });
      expect(changed.ok()).toBe(true);
      const feedback =
        status === 403
          ? agents(page).getByRole("alert").filter({ hasText: "Agents unavailable" })
          : page.locator("[data-sonner-toast]").filter({ hasText: "Couldn’t refresh agents" });
      await expect(feedback).toBeVisible();
      await expect(page.getByText("Private diagnostic that must not be shown")).toHaveCount(0);
      if (status === 403) {
        await expect(page.getByText(agent.name, { exact: true })).toHaveCount(0);
        await expect(
          page.getByRole("heading", { name: "Agent unavailable", exact: true }),
        ).toBeVisible();
        await expect(agents(page).getByRole("button", { name: "Try again" })).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Start conversation" })).toHaveCount(0);
      } else {
        await expect(agents(page).getByRole("link", { name: agent.name })).toBeVisible();
        await expect(page.getByRole("button", { name: "Start conversation" })).toBeVisible();
        failing = false;
        await feedback.getByRole("button", { name: "Retry" }).click();
        await expect(feedback).toHaveCount(0);
        await expect(agents(page).getByRole("link", { name: agent.name })).toBeVisible();
      }
      await sidebar(page).getByRole("link", { name: "Needs you" }).click();
      await expect(page.getByRole("heading", { name: "Needs you", exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Nothing needs you" })).toBeVisible();
      await page.unrouteAll({ behavior: "wait" });
    });
  }
});
