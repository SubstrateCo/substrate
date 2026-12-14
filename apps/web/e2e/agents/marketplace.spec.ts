import { isolateContext, test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("a marketplace deep link does not bypass the existing first-agent onboarding", async ({
  account,
  client,
}) => {
  const list = async () => {
    const response = await account.request.post("/api/v1/agents/list", { data: {} });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()).data.agents;
  };
  expect(await list()).toHaveLength(0);
  const user = await client(account);
  isolateContext(user.page);
  // Only native harness discovery is simulated. Authentication and the empty agent catalog
  // use the real backend. Marketplace is not an alternative first-agent onboarding flow.
  await user.page.addInitScript((organizationId) => {
    Object.defineProperty(window, "substrateHarness", {
      value: {
        synchronize: async () => ({ connected: true, organizationId }),
        onAuthChange: () => () => {},
        onStatusChange: () => () => {},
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
  await visit(user, undefined, "/agents", { section: "marketplace" });
  const onboarding = user.page.getByRole("heading", {
    name: "Set up your first agent",
    exact: true,
  });
  await expect(onboarding).toBeVisible();
  await expect(
    user.page.getByRole("button", { name: "Choose from marketplace", exact: true }),
  ).toHaveCount(0);
  await expect(user.page.getByRole("button", { name: "View Chief Bot", exact: true })).toHaveCount(
    0,
  );
  await user.page.reload();
  await expect(onboarding).toBeVisible();
  expect(await list()).toHaveLength(0);
});
