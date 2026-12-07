import { marketplaceTemplate } from "@substrate/contracts/agents/marketplace";

import { isolateContext, test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("first-agent onboarding does not trap a desktop user before or after adding a marketplace blueprint", async ({
  account,
  client,
}) => {
  test.setTimeout(30_000);
  const installationId = crypto.randomUUID();
  const headers = { "x-substrate-installation": installationId };
  const registered = await account.request.post("/api/v1/agent-work/device/register", {
    data: { installationId, name: "Marketplace regression desktop", platform: "darwin" },
  });
  expect(registered.ok(), await registered.text()).toBe(true);
  const list = async () => {
    const response = await account.request.post("/api/v1/agents/list", { headers, data: {} });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()).data.agents;
  };
  expect(await list()).toHaveLength(0);
  const user = await client(account);
  isolateContext(user.page);
  // Only native harness discovery is simulated. Catalog, authentication and installation use
  // the real backend. Native file preparation is covered by the desktop controller tests.
  await user.page.addInitScript((organizationId) => {
    Object.defineProperty(window, "substrateHarness", {
      value: {
        synchronize: async () => ({ connected: true, organizationId }),
        onAuthChange: () => () => {},
        status: async () => ({
          connected: true,
          organizationId,
          harnesses: [{ harness: "opencode", available: true, docsUrl: "https://opencode.ai" }],
        }),
        listModels: async ({ harness }: { harness: string }) => ({
          harness,
          status: "ready",
          models: [{ id: "fixture-model", name: "Regression fixture", isDefault: true }],
        }),
      },
    });
  }, account.organizationId);
  await user.page.route("**/api/v1/agents/marketplace/install", (route) =>
    route.continue({ headers: { ...route.request().headers(), ...headers } }),
  );
  await visit(user, undefined, "/agents");
  const onboarding = user.page.getByRole("heading", {
    name: "Set up your first agent",
    exact: true,
  });
  await expect(onboarding).toBeVisible();
  await user.page.getByRole("button", { name: "Choose from marketplace", exact: true }).click();
  // A direct reload with zero agents must remain in the marketplace, not return to the gate.
  await user.page.reload();
  await user.page.getByRole("button", { name: "View Chief Bot", exact: true }).click();
  await user.page.getByRole("button", { name: "Add agent", exact: true }).click();
  await user.page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
  expect(await list()).toHaveLength(0);
  await user.page.goBack();
  await expect(onboarding).toBeVisible();
  await user.page.getByRole("button", { name: "Choose from marketplace", exact: true }).click();
  await user.page.getByRole("button", { name: "View Chief Bot", exact: true }).click();
  await user.page.getByRole("button", { name: "Add agent", exact: true }).click();
  const installed = user.page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/v1/agents/marketplace/install") &&
      response.request().method() === "POST",
  );
  await user.page
    .getByRole("dialog")
    .getByRole("button", { name: "Add agent", exact: true })
    .click();
  const result = await installed;
  expect(result.ok(), await result.text()).toBe(true);
  const agent = (await result.json()).data;
  expect(agent.enabled).toBe(false);
  expect(agent.marketplace.templateId).toBe("chief-bot");
  await user.page.getByRole("button", { name: "Agent settings", exact: true }).click();
  await expect(
    user.page.getByRole("region", { name: "Agent settings", exact: true }),
  ).toBeVisible();
  await expect(onboarding).toHaveCount(0);
  await user.page.reload();
  await expect(
    user.page.getByRole("region", { name: "Agent settings", exact: true }),
  ).toBeVisible();
  await expect(onboarding).toHaveCount(0);
  const agents = await list();
  expect(agents).toHaveLength(1);
  expect(agents[0].id).toBe(agent.id);
});

test("starting from a marketplace template never sends its prompt or overwrites an existing draft", async ({
  account,
  client,
}) => {
  const installationId = crypto.randomUUID();
  const headers = { "x-substrate-installation": installationId };
  const registered = await account.request.post("/api/v1/agent-work/device/register", {
    data: { installationId, name: "Marketplace test desktop", platform: "win32" },
  });
  expect(registered.ok(), await registered.text()).toBe(true);
  const installed = await account.request.post("/api/v1/agents/marketplace/install", {
    headers,
    data: {
      organizationId: account.organizationId,
      requestId: crypto.randomUUID(),
      templateId: "meeting-recap",
      version: "1.0.0",
      name: "Supplied-note recap",
      harness: "claude",
      model: "fixture-model",
    },
  });
  expect(installed.ok(), await installed.text()).toBe(true);
  const agent = (await installed.json()).data;
  // The native asset staging has separate desktop tests; this fixture acknowledges its receipt.
  const prepared = await account.request.post("/api/v1/agents/marketplace/prepare", {
    headers,
    data: { id: agent.id, version: "1.0.0", contentHash: agent.marketplace.contentHash },
  });
  expect(prepared.ok(), await prepared.text()).toBe(true);
  const enabled = await account.request.post("/api/v1/agents/actors/save", {
    headers,
    data: {
      ...agent,
      marketplace: undefined,
      avatar: undefined,
      organizationId: undefined,
      enabled: true,
    },
  });
  expect(enabled.ok(), await enabled.text()).toBe(true);
  const user = await client(account);
  let sends = 0;
  user.page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/api/v1/messaging/messages"
    )
      sends++;
  });
  await visit(user, undefined, "/agents", { section: "marketplace" });
  const openTemplate = async () => {
    await user.page.getByRole("button", { name: "View Meeting Recap", exact: true }).click();
    await user.page.getByRole("button", { name: "Start conversation", exact: true }).click();
  };
  await openTemplate();
  const editor = user.page.getByRole("textbox", { name: /^Message / });
  await expect(editor).toHaveText(marketplaceTemplate("meeting-recap")!.firstPrompt);
  await editor.fill("My unfinished recap request");
  await user.page.getByRole("link", { name: "Marketplace", exact: true }).click();
  await openTemplate();
  await expect(editor).toHaveText("My unfinished recap request");
  expect(sends).toBe(0);
});
