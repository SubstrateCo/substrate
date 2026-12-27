import { createAgent } from "../test-support/agents/agent-work";
import { test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("a forbidden catalog refresh removes cached agent details and controls", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account);
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/agents", { agentId: agent.id });
  const agents = page
    .getByRole("complementary", { name: "Agents", exact: true })
    .getByRole("region", { name: "Your agents" });
  await expect(agents.getByRole("link", { name: agent.name })).toBeVisible();
  await expect(page.getByRole("button", { name: "Start conversation" })).toBeVisible();
  await page.route("**/api/v1/agents/list", (route) =>
    route.fulfill({
      status: 403,
      json: {
        success: false,
        error: { code: "FORBIDDEN", message: "Private diagnostic that must not be shown" },
      },
    }),
  );
  const changed = await account.request.post("/api/v1/agents/actors/update", {
    data: { id: agent.id, instructions: "Updated for catalog refresh" },
  });
  expect(changed.ok()).toBe(true);
  await expect(agents.getByRole("alert")).toContainText("Agents unavailable");
  await expect(page.getByText(agent.name, { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Start conversation" })).toHaveCount(0);
  await expect(page.getByText("Private diagnostic that must not be shown")).toHaveCount(0);
});
