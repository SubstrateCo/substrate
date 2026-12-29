import { createAgent } from "../../test-support/agents/agent-work";
import { visit } from "../../test-support/fixtures";
import { test } from "../../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

test("leaving settings saves a revert typed while the first edit is in flight", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account);
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/agents", { agentId: agent.id, settings: "overview" });
  const name = page.getByRole("textbox", { name: "Agent name" });
  const release = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  await page.route(
    "**/agents/actors/update",
    async (route) => {
      started.resolve();
      await release.promise;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    await name.fill("Temporary name");
    await name.blur();
    await started.promise;
    await name.fill(agent.name);
    await page.getByRole("link", { name: "When it runs" }).click();
  } finally {
    release.resolve();
  }
  await expect(page).toHaveURL(/settings=running/);
  await page.reload();
  await page.getByRole("link", { name: "General", exact: true }).click();
  await expect(name).toHaveValue(agent.name);
});
