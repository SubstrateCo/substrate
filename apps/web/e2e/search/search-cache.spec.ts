import { conversation, isolateContext, post, visit } from "../test-support/fixtures";
import { requestsOf } from "../test-support/measurement/request-measurement";
import { pauseClock } from "../test-support/search";
import { test } from "../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

test("workspace search reuses its launcher and unchanged searches instead of repeating server work", async ({
  account,
  client,
}) => {
  const channel = await conversation(account);
  await post(account, "messaging/messages", {
    conversationId: channel.id,
    body: "Cachebudget message",
  });
  await post(account, "tasks/mutations", {
    organizationId: account.organizationId,
    action: "createProject",
    name: "Cachebudget project",
  });
  const user = await client(account);
  const { page } = user;
  await visit(user, channel.id);
  const measurement = requestsOf(user);
  await measurement.take("workspace-ready");
  const searchPath = "POST /api/v1/context/search";
  const searchRequests = async (phase: string) =>
    (await measurement.take(phase)).filter((path) => path === searchPath);
  const input = page.getByRole("combobox", { name: "Search workspace", exact: true });
  const panel = page.getByRole("region", { name: "Workspace search", exact: true });
  const timings: Record<string, number> = {};
  let start = Date.now();
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(panel.getByRole("link", { name: `Private channel: ${channel.name}` })).toBeVisible();
  timings.emptyOpenMs = Date.now() - start;
  expect.soft(await searchRequests("empty-open")).toHaveLength(0);

  await input.fill("Cachebudget");
  await expect(panel.getByRole("link", { name: "Message: Cachebudget message" })).toBeVisible();
  expect(await searchRequests("first-query")).toHaveLength(1);
  await panel.getByRole("tab", { name: "Projects", exact: true }).click();
  await expect(panel.getByRole("link", { name: "Project: Cachebudget project" })).toBeVisible();
  expect(await searchRequests("first-project-tab")).toHaveLength(1);

  start = Date.now();
  await panel.getByRole("tab", { name: "All", exact: true }).click();
  await expect(panel.getByRole("link", { name: "Message: Cachebudget message" })).toBeVisible();
  timings.cachedTabMs = Date.now() - start;
  expect.soft(await searchRequests("cached-tab")).toHaveLength(0);

  start = Date.now();
  await input.fill(" Cachebudget ");
  await expect(panel.getByRole("link", { name: "Message: Cachebudget message" })).toBeVisible();
  timings.normalizedQueryMs = Date.now() - start;
  expect.soft(await searchRequests("normalized-query")).toHaveLength(0);

  await page.keyboard.press("Escape");
  isolateContext(page);
  await page.clock.install({ time: new Date() });
  await page.clock.runFor(31_000);
  await measurement.take("age-cache");
  start = Date.now();
  await page.keyboard.press("ControlOrMeta+k");
  await input.fill("Cachebudget");
  await page.clock.runFor(250);
  await expect(panel.getByRole("link", { name: "Message: Cachebudget message" })).toBeVisible();
  timings.reopenAfter31SecondsMs = Date.now() - start;
  expect.soft(await searchRequests("reopen-after-31-seconds")).toHaveLength(0);
  await test.info().attach("search-timings", {
    contentType: "application/json",
    body: JSON.stringify(timings, null, 2),
  });
});

test("a message in an unopened conversation invalidates cached search without an eager search request", async ({
  account,
  client,
}) => {
  const [current, other] = await Promise.all([conversation(account), conversation(account)]);
  const user = await client(account);
  const { page } = user;
  await visit(user, current.id);
  await pauseClock(page);
  const measurement = requestsOf(user);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const input = page.getByRole("combobox", { name: "Search workspace", exact: true });
  await input.fill("Freshbudget");
  await page.clock.runFor(200);
  await expect(page.getByText("No results for “Freshbudget”", { exact: true })).toBeVisible();
  await measurement.take("initial-empty-result");

  const since = user.events.length;
  await post(account, "messaging/messages", {
    conversationId: other.id,
    body: "Freshbudget message",
  });
  await user.waitForEvent(
    since,
    (event) =>
      event.type === "change" &&
      event.domain === "messaging" &&
      event.scope === "messages" &&
      event.conversationId === other.id,
    "Search receives changes from accessible conversations even when they are not open",
  );
  await page.clock.runFor(100);
  expect(
    (await measurement.take("message-invalidation")).filter(
      (path) => path === "POST /api/v1/context/search",
    ),
  ).toHaveLength(0);

  await page.keyboard.press("Escape");
  await expect(input).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+k");
  await page.clock.runFor(200);
  await expect(page.getByRole("link", { name: "Message: Freshbudget message" })).toBeVisible();
  expect(
    (await measurement.take("invalidated-revisit")).filter(
      (path) => path === "POST /api/v1/context/search",
    ),
  ).toHaveLength(1);
});
