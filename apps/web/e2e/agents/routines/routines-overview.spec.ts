import { createAgent, finishTurn } from "../../test-support/agents/agent-work";
import { seedAgentWork } from "../../test-support/agents/database";
import { createRoutine, scheduledTurn } from "../../test-support/agents/routines";
import { test, visit, type Actor, type Client } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test("Routines shows no schedules, schedules without runs, and a filtered empty state", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account, "Atlas");
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/agents");
  const views = page.getByRole("navigation", { name: "Agent views" });
  await views.getByRole("link", { name: "Routines", exact: true }).click();
  await expect(views.getByRole("link", { name: "Needs you", exact: true })).not.toHaveAttribute(
    "aria-current",
    "page",
  );
  const overview = page.getByRole("region", { name: "Routines overview", exact: true });
  await expect(
    overview.getByRole("heading", { name: "No routines yet", exact: true }),
  ).toBeVisible();
  await expect(overview.getByText(/All time\. Date filters apply/)).toBeVisible();
  await expect(
    overview.getByRole("button", { name: "Remove Date filter", exact: true }),
  ).toHaveCount(0);

  await createRoutine(account, agent, "Morning inbox digest", { cron: "0 9 * * 1-5" });
  await visit(user, undefined, "/agents", { section: "routines" });
  await expect(
    overview.getByRole("heading", { name: "No routine runs yet", exact: true }),
  ).toBeVisible();
  await overview.getByRole("searchbox", { name: "Search routine history" }).fill("no matching run");
  await expect(
    overview.getByRole("heading", { name: "No matching routine runs", exact: true }),
  ).toBeVisible();
  await overview.getByRole("button", { name: "Clear filters", exact: true }).last().click();
  await expect(overview.getByRole("searchbox", { name: "Search routine history" })).toHaveValue("");
  await overview.getByRole("button", { name: "Manage routines", exact: true }).last().click();
  await expect(
    page
      .getByRole("region", { name: "Agent settings", exact: true })
      .getByRole("searchbox", { name: "Search routines" }),
  ).toBeVisible();
});

/**
 * Atlas has one routine run plus 30 copies (31, one more than a history page), Scout one finished
 * and one live run, and Nova a schedule without runs. The page opens before any run exists, so
 * the runs arrive live as they did at HEAD.
 */
async function routineRuns(account: Actor, client: (actor: Actor) => Promise<Client>) {
  const [atlas, scout, nova] = await Promise.all([
    createAgent(account, "Atlas"),
    createAgent(account, "Scout"),
    createAgent(account, "Nova"),
  ]);
  // Only the seed step fires these: their own schedule is next New Year, and each runs once.
  const once = { cron: "0 9 1 1 *", maxRuns: 1 };
  const digest = await createRoutine(account, atlas, "Inbox digest", once);
  const summary = await createRoutine(account, scout, "Weekly customer risk summary", once);
  const pipeline = await createRoutine(account, scout, "Pipeline review", once);
  await createRoutine(account, nova, "Release notes check", once);
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/agents", { section: "routines" });
  const overview = page.getByRole("region", { name: "Routines overview", exact: true });
  await expect(
    overview.getByRole("heading", { name: "No routine runs yet", exact: true }),
  ).toBeVisible();
  await seedAgentWork({ fire: [digest.id, summary.id] });
  const finished = await Promise.all([
    scheduledTurn(account, atlas),
    scheduledTurn(account, scout),
  ]);
  await Promise.all(
    finished.map((turn) => finishTurn(account, turn, { status: "completed", outcome: "silent" })),
  );
  await seedAgentWork({
    clone: [{ turnId: finished[0].context.turnId, count: 30 }],
    fire: [pipeline.id],
  });
  const running = await scheduledTurn(account, scout);
  const history = overview.getByRole("list", { name: "History routine runs", exact: true });
  const live = overview.getByRole("list", { name: "Running routine runs", exact: true });
  await test.step("live and past runs arrive on the open page", async () => {
    await expect(history.getByRole("listitem")).toHaveCount(31);
    await expect(history.getByText("Inbox digest", { exact: true }).first()).toBeVisible();
    await expect(live.getByText("Pipeline review", { exact: true })).toBeVisible();
    await expect(live.getByRole("button", { name: "Stop", exact: true })).toHaveCount(1);
  });
  const scroll = overview.locator('[data-slot="page-scroll-body"]');
  const search = overview.getByRole("searchbox", { name: "Search routine history" });
  return {
    atlas,
    running,
    user,
    page,
    overview,
    history,
    live,
    search,
    pager: overview.getByRole("navigation", { name: "Routine history pagination", exact: true }),
    clearFilters: () =>
      overview.getByRole("button", { name: "Clear filters", exact: true }).last().click(),
    filter: async (name: string, option: string) => {
      await overview.getByRole("button", { name: "Filter", exact: true }).click();
      await page.getByRole("option", { name, exact: true }).click();
      await page.getByRole("option", { name: option, exact: true }).click();
    },
    fitsWidth: () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    headerStaysFixed: async () => {
      await scroll.evaluate((element) => element.scrollTo(0, 0));
      const header = overview.getByRole("heading", { name: "Routines", exact: true });
      const headerBounds = await header.boundingBox();
      await history.getByRole("button").last().scrollIntoViewIfNeeded();
      expect(
        await header.boundingBox(),
        "the page header stays fixed while history scrolls",
      ).toEqual(headerBounds);
      await expect(search).toBeInViewport();
      expect(await scroll.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
      expect(await overview.evaluate((element) => element.scrollTop)).toBe(0);
    },
  };
}

for (const [device, viewport] of [
  ["desktop", { width: 1440, height: 900 }],
  ["mobile", { width: 390, height: 844 }],
] as const) {
  test(`Routines on ${device} pages runs under a fixed header and combines date, agent and search filters`, async ({
    account,
    client,
  }) => {
    const runs = await routineRuns(account, client);
    const { page, overview, history, live, pager, search } = runs;
    await page.setViewportSize(viewport);
    await visit(runs.user, undefined, "/agents", { section: "routines" });
    await expect(history.getByRole("listitem")).toHaveCount(31);
    await expect(live.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
    await test.step("the header stays fixed while the history scrolls", runs.headerStaysFixed);

    await test.step("older runs load on the next page while live runs stay", async () => {
      await pager.getByRole("button", { name: "Next page", exact: true }).click();
      await expect(pager.getByText("Page 2", { exact: true })).toBeVisible();
      await expect(history.getByRole("listitem")).toHaveCount(1);
      await expect(history.getByRole("img", { name: "Atlas" })).toBeVisible();
      await expect(pager.getByRole("button", { name: "Next page", exact: true })).toBeDisabled();
      await expect(live.getByRole("button", { name: "Stop", exact: true })).toHaveCount(1);
      expect(await runs.fitsWidth(), `${device} older runs fit the width`).toBe(true);
    });

    await test.step("a date filter queries the server and returns to the first page", async () => {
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
    });

    await test.step("the agent filter applies on top of the date filter", async () => {
      await runs.filter("Agent", "Scout");
      await expect(
        overview.getByRole("button", { name: "Date: Last 7 days", exact: true }),
      ).toBeVisible();
      await expect(history.getByRole("listitem")).toHaveCount(1);
      await expect(
        history.getByText("Weekly customer risk summary", { exact: true }),
      ).toBeVisible();
      await expect(live.getByText("Pipeline review", { exact: true })).toBeVisible();
      await expect(live.getByRole("button", { name: "Stop", exact: true })).toHaveCount(1);
      await expect(overview.getByRole("button", { name: /Past runs 1/ })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
    });

    await test.step("an empty match clears back to all runs", async () => {
      await search.fill("no matching routine");
      await expect(
        overview.getByRole("heading", { name: "No matching routine runs", exact: true }),
      ).toBeVisible();
      await runs.clearFilters();
      await expect(history.getByRole("listitem")).toHaveCount(31);
      await expect(search).toHaveValue("");
      await expect(
        overview.getByRole("button", { name: "Date: Last 7 days", exact: true }),
      ).toHaveCount(0);
      if (device === "mobile") {
        await expect(
          overview.getByRole("heading", { name: "Routines", exact: true }),
        ).toBeVisible();
        expect(
          await overview.evaluate((element) => element.scrollWidth <= element.clientWidth),
        ).toBe(true);
      }
      expect(await runs.fitsWidth(), `${device} routines fit the width`).toBe(true);
    });
    await finishTurn(account, runs.running, { status: "completed", outcome: "silent" });
  });
}

test("Routines shows avatars and counts, matches agent names, empties for an agent without runs, and opens live work", async ({
  account,
  client,
}) => {
  const runs = await routineRuns(account, client);
  const { page, overview, history, live, search } = runs;

  await test.step("live and past runs from all agents, with avatars and counts", async () => {
    await expect(history.getByRole("img", { name: "Atlas" }).first()).toBeVisible();
    await expect(live.getByRole("img", { name: "Scout" })).toBeVisible();
    await expect(
      overview.locator("dl > div").filter({ hasText: "Running now" }).locator("dd"),
    ).toHaveText("1");
    await expect(
      overview.locator("dl > div").filter({ hasText: "Past runs" }).locator("dd"),
    ).toHaveText("31");
  });

  await test.step("search matches agent names", async () => {
    await search.fill("Atlas");
    await expect(history.getByText("Inbox digest", { exact: true }).first()).toBeVisible();
    await expect(history.getByText("Weekly customer risk summary", { exact: true })).toHaveCount(0);
    await expect(live).toHaveCount(0);
    await search.clear();
  });

  await test.step("an agent without past runs shows no history", async () => {
    await runs.filter("Agent", "Nova");
    await expect(history).toHaveCount(0);
    await expect(live).toHaveCount(0);
    await runs.clearFilters();
    await expect(history.getByRole("listitem")).toHaveCount(31);
  });

  await test.step("a live run opens its work and Back returns to Routines", async () => {
    await live.getByRole("button", { name: "Pipeline review", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`turnId=${runs.running.context.turnId}`));
    await expect(page.getByRole("heading", { name: "Routines", exact: true })).toHaveCount(0);
    await page.goBack();
    await expect(overview.getByRole("heading", { name: "Routines", exact: true })).toBeVisible();
  });

  await test.step("the activity API rejects bad dates and finds nothing in the future", async () => {
    const future = await account.request.get(
      `/api/v1/agent-work/agents/${runs.atlas.id}/activity`,
      {
        params: {
          organizationId: account.organizationId,
          sessionKind: "routine",
          since: "2200-01-01T00:00:00Z",
        },
      },
    );
    expect(future.ok()).toBe(true);
    expect((await future.json()).data.turns).toEqual([]);
    const invalid = await account.request.get(
      `/api/v1/agent-work/agents/${runs.atlas.id}/activity`,
      { params: { organizationId: account.organizationId, since: "yesterday" } },
    );
    expect(invalid.status()).toBe(400);
  });
  await finishTurn(account, runs.running, { status: "completed", outcome: "silent" });
});
