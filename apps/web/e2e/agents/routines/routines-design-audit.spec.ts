import { callTool, createAgent, finishTurn } from "../../test-support/agents/agent-work";
import { test, visit } from "../../test-support/fixtures";
import { createRoutine, scheduledTurn } from "../../test-support/agents/routines";
import { captureScreenshot } from "../../test-support/screenshots";
import { expect, type Page } from "@playwright/test";

async function captureRoutines(page: Page, name: string) {
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    if (theme === "dark") await expect(page.locator("html")).toHaveClass(/dark/);
    else await expect(page.locator("html")).not.toHaveClass(/dark/);
    await captureScreenshot(page, `routines-redesign-${name}-${theme}`, { fullPage: false });
  }
}

test("routines audit: no schedules, schedules without runs, and filtered empty state", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account, "Atlas");
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/agents", { section: "routines" });
  const overview = page.getByRole("region", { name: "Routines overview", exact: true });
  await expect(
    overview.getByRole("heading", { name: "No routines yet", exact: true }),
  ).toBeVisible();
  await expect(overview.getByText(/All time\. Date filters apply/)).toBeVisible();
  await expect(
    overview.getByRole("button", { name: "Remove Date filter", exact: true }),
  ).toHaveCount(0);
  await captureRoutines(page, "empty");
  await createRoutine(account, agent, "Morning inbox digest", { cron: "0 9 * * 1-5" });
  await visit(user, undefined, "/agents", { section: "routines" });
  await expect(
    overview.getByRole("heading", { name: "No routine runs yet", exact: true }),
  ).toBeVisible();
  await captureRoutines(page, "scheduled-no-history");
  await overview.getByRole("searchbox", { name: "Search routine history" }).fill("no matching run");
  await expect(
    overview.getByRole("heading", { name: "No matching routine runs", exact: true }),
  ).toBeVisible();
  await captureRoutines(page, "no-matches");
  await overview.getByRole("button", { name: "Clear filters", exact: true }).last().click();
  await expect(overview.getByRole("searchbox", { name: "Search routine history" })).toHaveValue("");
  await overview.getByRole("button", { name: "Manage routines", exact: true }).last().click();
  await expect(
    page
      .getByRole("region", { name: "Agent settings", exact: true })
      .getByRole("searchbox", { name: "Search routines" }),
  ).toBeVisible();
  await visit(user, undefined, "/agents", { section: "routines" });
  await page.setViewportSize({ width: 390, height: 844 });
  await captureRoutines(page, "mobile-empty");
});

test("routines audit: large history, date and agent filters, fixed header and mobile", async ({
  account,
  client,
}) => {
  test.setTimeout(180_000);
  const first = await createAgent(account, "Atlas");
  const second = await createAgent(account, "Scout");
  for (let index = 0; index < 35; index++) {
    const names = [
      "Inbox digest",
      "Customer follow-up review",
      "Launch readiness check",
      "Open task summary",
      "Support handoff",
    ];
    await createRoutine(
      account,
      first,
      `${names[index % names.length]} · Team ${Math.floor(index / names.length) + 1}`,
      { maxRuns: 1 },
    );
  }
  await createRoutine(account, second, "Pipeline review", { maxRuns: 1 });
  await createRoutine(account, second, "Weekly customer risk summary", { maxRuns: 1 });
  for (let index = 0; index < 35; index++) {
    const turn = await scheduledTurn(account, first);
    if (index % 3 !== 0)
      await callTool(account, turn, "reply", {
        body: "The scheduled review is complete. Findings and next steps are ready.",
      });
    await finishTurn(account, turn, {
      status: "completed",
      outcome: index % 3 === 0 ? "silent" : "replied",
    });
  }
  const finished = await scheduledTurn(account, second);
  await finishTurn(account, finished, { status: "completed", outcome: "silent" });
  const running = await scheduledTurn(account, second);
  await createRoutine(account, first, "Tomorrow’s launch digest", { cron: "0 9 * * *" });
  const user = await client(account);
  const { page } = user;
  const overview = page.getByRole("region", { name: "Routines overview", exact: true });
  const history = overview.getByRole("list", { name: "History routine runs", exact: true });
  const live = overview.getByRole("list", { name: "Running routine runs", exact: true });
  const scroll = overview.locator('[data-slot="page-scroll-body"]');
  const pager = overview.getByRole("navigation", {
    name: "Routine history pagination",
    exact: true,
  });
  for (const [device, viewport] of [
    ["desktop", { width: 1440, height: 900 }],
    ["mobile", { width: 390, height: 844 }],
  ] as const) {
    await page.setViewportSize(viewport);
    await visit(user, undefined, "/agents", { section: "routines" });
    await expect(history.getByRole("listitem")).toHaveCount(31);
    await expect(live.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
    await scroll.evaluate((element) => element.scrollTo(0, 0));
    await captureRoutines(page, `${device}-large-history`);
    const header = overview.getByRole("heading", { name: "Routines", exact: true });
    const search = overview.getByRole("searchbox", { name: "Search routine history" });
    const headerBounds = await header.boundingBox();
    await history.getByRole("button").last().scrollIntoViewIfNeeded();
    expect(await header.boundingBox(), "the page header stays fixed while history scrolls").toEqual(
      headerBounds,
    );
    await expect(search).toBeInViewport();
    expect(await scroll.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    expect(await overview.evaluate((element) => element.scrollTop)).toBe(0);
    await captureRoutines(page, `${device}-scrolled-history`);
    await pager.getByRole("button", { name: "Next page", exact: true }).click();
    await expect(pager.getByText("Page 2", { exact: true })).toBeVisible();
    await expect(history.getByRole("listitem")).toHaveCount(5);
    await expect(pager.getByRole("button", { name: "Next page", exact: true })).toBeDisabled();
    await expect(live.getByRole("button", { name: "Stop", exact: true })).toHaveCount(1);
    await captureRoutines(page, `${device}-older-history`);
    await overview.getByRole("button", { name: "Filter", exact: true }).click();
    await page.getByRole("option", { name: "Date", exact: true }).click();
    await Promise.all([
      page.waitForResponse(
        (response) =>
          response.ok() &&
          response.url().includes("/activity?") &&
          new URL(response.url()).searchParams.has("since"),
      ),
      page.getByRole("option", { name: "Last 7 days", exact: true }).click(),
    ]);
    await expect(
      overview.getByRole("button", { name: "Date: Last 7 days", exact: true }),
    ).toBeVisible();
    await expect(pager.getByText("Page 1", { exact: true })).toBeVisible();
    await overview.getByRole("button", { name: "Filter", exact: true }).click();
    await page.getByRole("option", { name: "Agent", exact: true }).click();
    await page.getByRole("option", { name: "Scout", exact: true }).click();
    await expect(history.getByRole("listitem")).toHaveCount(1);
    await expect(live.getByRole("button", { name: "Stop", exact: true })).toHaveCount(1);
    await expect(overview.getByRole("button", { name: /Past runs 1/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await captureRoutines(page, `${device}-filtered`);
    await search.fill("no matching routine");
    await expect(
      overview.getByRole("heading", { name: "No matching routine runs", exact: true }),
    ).toBeVisible();
    await captureRoutines(page, `${device}-no-matches`);
    await overview.getByRole("button", { name: "Clear filters", exact: true }).last().click();
    await expect(history.getByRole("listitem")).toHaveCount(31);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  }
  const future = await account.request.get(`/api/v1/agent-work/agents/${first.id}/activity`, {
    params: {
      organizationId: account.organizationId,
      sessionKind: "routine",
      since: "2200-01-01T00:00:00Z",
    },
  });
  expect(future.ok()).toBe(true);
  expect((await future.json()).data.turns).toEqual([]);
  const invalid = await account.request.get(`/api/v1/agent-work/agents/${first.id}/activity`, {
    params: { organizationId: account.organizationId, since: "yesterday" },
  });
  expect(invalid.status()).toBe(400);
  await finishTurn(account, running, { status: "completed", outcome: "silent" });
});
