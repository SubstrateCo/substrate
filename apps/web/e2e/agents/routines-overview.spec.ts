import { createAgent, finishTurn, type HomedAgent } from "../test-support/agent-work";
import { test, visit, type Actor } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { expect } from "@playwright/test";
import { z } from "zod";

const claimResult = z.object({
  data: z.object({
    turns: z.array(
      z.object({
        turn: z.object({ id: z.string(), attempt: z.number() }),
      }),
    ),
  }),
});

async function scheduledTurn(owner: Actor, agent: HomedAgent) {
  let claimed: { id: string; attempt: number } | undefined;
  await expect
    .poll(
      async () => {
        const response = await owner.request.post("/api/v1/agent-work/host/claim", {
          headers: { "x-substrate-installation": agent.installationId },
          data: { organizationId: owner.organizationId, installationId: agent.installationId },
        });
        expect(response.ok(), await response.text()).toBe(true);
        claimed = claimResult.parse(await response.json()).data.turns[0]?.turn;
        return !!claimed;
      },
      { timeout: 95_000, intervals: [1000] },
    )
    .toBe(true);
  const { id: turnId, attempt } = claimed!;
  const started = await owner.request.post(`/api/v1/agent-work/host/turns/${turnId}/start`, {
    headers: { "x-substrate-installation": agent.installationId },
    data: { organizationId: owner.organizationId, installationId: agent.installationId, attempt },
  });
  expect(started.ok(), await started.text()).toBe(true);
  return { agent, context: { turnId, attempt } };
}

test("Routines aggregates live and past runs across agents with avatars, search and work links", async ({
  account,
  client,
}) => {
  test.setTimeout(150_000);
  const first = await createAgent(account, "Atlas");
  const second = await createAgent(account, "Scout");
  const user = await client(account);
  await visit(user, undefined, "/agents");
  await user.page
    .getByRole("navigation", { name: "Agent views" })
    .getByRole("link", { name: "Routines", exact: true })
    .click();
  await expect(
    user.page
      .getByRole("navigation", { name: "Agent views" })
      .getByRole("link", { name: "Needs you", exact: true }),
  ).not.toHaveAttribute("aria-current", "page");
  const overview = user.page.getByRole("region", { name: "Routines overview" });
  await expect(overview.getByText("No routine runs yet", { exact: true })).toBeVisible();
  await captureScreenshot(user.page, "routines-empty");

  const routines: string[] = [];
  for (const [agent, name] of [
    [first, "Inbox digest"],
    [second, "Pipeline review"],
  ] as const) {
    const response = await account.request.post("/api/v1/agent-work/routines", {
      data: {
        organizationId: account.organizationId,
        agentId: agent.id,
        name,
        prompt: `Prepare the ${name.toLowerCase()}.`,
        cron: "* * * * *",
        timezone: "UTC",
        destination: null,
        enabled: true,
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    routines.push(
      z.object({ data: z.object({ id: z.string() }) }).parse(await response.json()).data.id,
    );
  }
  const [completed, running] = await Promise.all([
    scheduledTurn(account, first),
    scheduledTurn(account, second),
  ]);
  await finishTurn(account, completed, { status: "completed", outcome: "silent" });
  // Move the next occurrence away while retaining the live turn.
  for (const id of routines) {
    const response = await account.request.patch(`/api/v1/agent-work/routines/${id}`, {
      data: { organizationId: account.organizationId, changes: { cron: "0 9 1 1 *" } },
    });
    expect(response.ok(), await response.text()).toBe(true);
  }
  const history = overview.getByRole("list", { name: "History routine runs" });
  const live = overview.getByRole("list", { name: "Running routine runs" });
  await expect(history.getByText("Inbox digest", { exact: true })).toBeVisible();
  await expect(live.getByText("Pipeline review", { exact: true })).toBeVisible();
  await expect(history.getByRole("img", { name: "Atlas" })).toBeVisible();
  await expect(live.getByRole("img", { name: "Scout" })).toBeVisible();
  await expect(
    overview
      .locator('[data-slot="card"]')
      .filter({ hasText: "Running now" })
      .getByRole("heading", { name: "1", exact: true }),
  ).toBeVisible();
  await expect(
    overview
      .locator('[data-slot="card"]')
      .filter({ hasText: "Past runs" })
      .getByRole("heading", { name: "1", exact: true }),
  ).toBeVisible();
  await captureScreenshot(user.page, "routines-desktop");
  await overview.getByRole("searchbox", { name: "Search routine history" }).fill("Atlas");
  await expect(history.getByText("Inbox digest", { exact: true })).toBeVisible();
  await expect(live).toHaveCount(0);
  await overview.getByRole("searchbox", { name: "Search routine history" }).fill("no match");
  await expect(overview.getByText("No matching routine runs", { exact: true })).toBeVisible();
  await overview.getByRole("searchbox", { name: "Search routine history" }).clear();
  await overview.getByRole("button", { name: "Filter", exact: true }).click();
  await user.page.getByRole("option", { name: "Agent", exact: true }).click();
  await user.page.getByRole("option", { name: /Scout/ }).click();
  await expect(live.getByText("Pipeline review", { exact: true })).toBeVisible();
  await expect(history).toHaveCount(0);
  await captureScreenshot(user.page, "routines-filtered");
  await overview.getByRole("button", { name: "Clear filters", exact: true }).click();
  await expect(history.getByText("Inbox digest", { exact: true })).toBeVisible();
  await user.page.setViewportSize({ width: 1024, height: 768 });
  await captureScreenshot(user.page, "routines-compact");
  await user.page.setViewportSize({ width: 390, height: 844 });
  await expect(overview.getByRole("heading", { name: "Routines", exact: true })).toBeVisible();
  expect(await overview.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
    true,
  );
  await captureScreenshot(user.page, "routines-narrow");
  await user.page.setViewportSize({ width: 1440, height: 900 });
  await live.getByRole("button").click();
  await expect(user.page).toHaveURL(new RegExp(`turnId=${running.context.turnId}`));
  await expect(user.page.getByRole("heading", { name: "Routines", exact: true })).toHaveCount(0);
  await user.page.goBack();
  await expect(overview.getByRole("heading", { name: "Routines", exact: true })).toBeVisible();
  await finishTurn(account, running, { status: "completed", outcome: "silent" });
});
