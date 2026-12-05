import { createAgent } from "../../test-support/agents/agent-work";
import { test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test("skills catalog searches through the backend, supports direct repository import, and does not retry a rate-limited search", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account, "Design partner");
  const user = await client(account);
  await visit(user, undefined, "/agents", { agentId: agent.id, settings: "skills" });
  const sheet = user.page.getByRole("region", { name: "Agent settings", exact: true });
  await expect(sheet.getByRole("heading", { name: "Catalog skills", exact: true })).toBeVisible();
  await sheet.getByRole("tab", { name: "Browse skills", exact: true }).click();
  const response = user.page.waitForResponse((reply) =>
    reply.url().endsWith("/api/v1/agents/skills/search"),
  );
  await sheet.getByRole("searchbox", { name: "Search skill catalog" }).fill("web-design");
  const searched = await response;
  expect(searched.ok(), await searched.text()).toBe(true);
  // The E2E server searches the local catalog stub (apps/server/scripts/skills-catalog-stub.ts).
  const results = sheet.getByRole("list", { name: "Skill search results" });
  const stubResults = [
    /^stub-web-design-reviewsubstrate-e2e\/catalog-fixtures980 installs/,
    /^stub-layout-auditsubstrate-e2e\/catalog-fixtures34 installs/,
  ];
  await expect(results.getByRole("listitem")).toHaveText(stubResults);
  await user.page.setViewportSize({ width: 390, height: 900 });
  await sheet.getByRole("tab", { name: "Browse skills", exact: true }).click();
  await sheet.getByRole("searchbox", { name: "Search skill catalog" }).fill("web-design");
  await expect(results.getByRole("listitem")).toHaveText(stubResults);
  const input = sheet.getByRole("searchbox", { name: "Search skill catalog" });
  const bounds = await input.boundingBox();
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
  await user.page.setViewportSize({ width: 1440, height: 900 });
  await sheet.getByRole("tab", { name: "Browse skills", exact: true }).click();
  await sheet.getByRole("textbox", { name: "GitHub repository" }).fill("vercel-labs/agent-skills");
  await sheet.getByRole("button", { name: "Import", exact: true }).click();
  await expect(
    sheet.getByText("Open this agent on its home desktop to preview and add skills."),
  ).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Add skill", exact: true })).toHaveCount(0);

  // Catalog search does not retry a rate-limited request. As at HEAD, this starts from its own
  // agent and a new page that has made no search yet.
  const writer = await createAgent(account, "Writing partner");
  const limited = await client(account);
  let calls = 0;
  // A transport failure fixture, not a substitute catalog/backend workflow.
  await limited.page.route("**/api/v1/agents/skills/search", async (route) => {
    calls++;
    await route.fulfill({
      status: 429,
      headers: { "Retry-After": "60" },
      json: { success: false, error: { code: "RATE_LIMITED", message: "Slow down" } },
    });
  });
  await visit(limited, undefined, "/agents", { agentId: writer.id, settings: "skills" });
  await limited.page.getByRole("tab", { name: "Browse skills", exact: true }).click();
  await limited.page.getByRole("searchbox", { name: "Search skill catalog" }).fill("writing");
  await expect(
    limited.page.getByText("Search is paused to respect rate limits. Try again shortly."),
  ).toBeVisible();
  await limited.page.getByRole("searchbox", { name: "Search skill catalog" }).fill("testing");
  await expect(
    limited.page.getByText("Search is paused to respect rate limits. Try again shortly."),
  ).toBeVisible();
  expect(calls).toBe(1);
});
