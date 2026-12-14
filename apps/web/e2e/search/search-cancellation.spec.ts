import { conversation, post, visit } from "../test-support/fixtures";
import { pauseClock, searches } from "../test-support/search";
import { project } from "../test-support/tasks";
import { test } from "../test-support/workspace-fixtures";
import { expect, type Page, type Request } from "@playwright/test";

async function holdSearch(page: Page, query: string) {
  const ready = Promise.withResolvers<Request>();
  const release = Promise.withResolvers<void>();
  const delivered = Promise.withResolvers<void>();
  await page.route("**/api/v1/context/search", async (route) => {
    if (route.request().postDataJSON().query !== query) return route.continue();
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    ready.resolve(route.request());
    await release.promise;
    try {
      await route.fulfill({ response });
    } finally {
      delivered.resolve();
    }
  });
  return {
    ready: ready.promise,
    async close() {
      release.resolve();
      await delivered.promise;
    },
  };
}

test("workspace search and reference search abort obsolete work, and workspace search ignores its late response", async ({
  account,
  client,
}) => {
  const channel = await conversation(account);
  await post(account, "messaging/messages", {
    conversationId: channel.id,
    body: "Obsolete search result",
  });
  const user = await client(account);
  const { page } = user;
  await visit(user, channel.id);
  await pauseClock(page);
  const requests = searches(page);
  const held = await holdSearch(page, "Obsolete");
  const input = page.getByRole("combobox", { name: "Search workspace", exact: true });
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await input.fill("Obsolete");
  await page.clock.runFor(200);
  const request = await held.ready;
  try {
    const aborted = page.waitForEvent("requestfailed", {
      predicate: (failed) => failed === request,
    });
    await input.fill("Replacement");
    expect((await aborted).failure()?.errorText).toContain("ERR_ABORTED");
    expect(requests.map((request) => request.query)).toEqual(["Obsolete"]);
  } finally {
    await held.close();
  }
  const panel = page.getByRole("region", { name: "Workspace search", exact: true });
  await expect(panel.getByText("Obsolete search result", { exact: true })).toHaveCount(0);
  const replacement = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/v1/context/search" &&
      response.request().postDataJSON().query === "Replacement",
  );
  await page.clock.runFor(200);
  expect((await replacement).ok()).toBe(true);

  await test.step("reference search aborts the previous audience request while typing", async () => {
    await page.unroute("**/api/v1/context/search");
    await page.keyboard.press("Escape");
    const editor = page.getByRole("textbox", { name: /^Message / });
    await editor.fill("@user:");
    await expect(page.getByRole("tab", { name: "People", exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await page.clock.runFor(250);
    const held = await holdSearch(page, "Obsolete");
    await editor.fill("@user:Obsolete");
    await page.clock.runFor(250);
    const request = await held.ready;
    await page.clock.resume();
    try {
      const aborted = page.waitForEvent("requestfailed", {
        predicate: (failed) =>
          failed.url() === request.url() && failed.postData() === request.postData(),
      });
      await editor.fill("@user:Replacement");
      expect((await aborted).failure()?.errorText).toContain("ERR_ABORTED");
    } finally {
      await held.close();
    }
  });
});

test("closing the task-link picker aborts even an empty browse query", async ({
  account,
  client,
}) => {
  const work = await project(account);
  const task = await post<{ id: string }>(account, "tasks/mutations", {
    action: "createTask",
    organizationId: account.organizationId,
    projectEntityId: work.entityId,
    title: "Link cancellation",
  });
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/tasks", { projectId: work.entityId, taskId: task.id });
  // The task detail renders before the clock stops, so a paused timer cannot hold it back.
  await page.getByRole("button", { name: "Add to task", exact: true }).click();
  const link = page.getByRole("button", { name: "Link a task", exact: true });
  await expect(link).toBeVisible();
  await pauseClock(page);
  await page.clock.runFor(200);
  const held = await holdSearch(page, "");
  await link.click();
  const dialog = page.getByRole("dialog", { name: "Link a task", exact: true });
  await dialog.getByRole("combobox", { name: "Task", exact: true }).click();
  await page.clock.runFor(200);
  const request = await held.ready;
  // Escape closes the topmost layer. The picker's search moves focus on a timer that the paused
  // clock holds, so focus it here: the first Escape then closes the picker, not the whole dialog.
  const search = page.getByRole("combobox", { name: "Search tasks", exact: true });
  await search.focus();
  try {
    const aborted = page.waitForEvent("requestfailed", {
      predicate: (failed) => failed === request,
    });
    await page.keyboard.press("Escape");
    expect((await aborted).failure()?.errorText).toContain("ERR_ABORTED");
  } finally {
    await held.close();
  }
  // Closing layers unmount after timers that the paused clock holds.
  await page.clock.runFor(1_000);
  await expect(search).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await page.clock.runFor(1_000);
  await expect(dialog).toHaveCount(0);
});

test("CRM search waits for typing to settle and aborts the old request immediately", async ({
  account,
  client,
}) => {
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/contacts", { section: "companies" });
  const input = page.getByRole("searchbox", { name: "Search companies", exact: true });
  await expect(input).toBeEditable();
  await pauseClock(page);
  const requests: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    const search = url.searchParams.get("search");
    if (url.pathname === "/api/v1/contacts/companies" && search) requests.push(search);
  });
  const release = Promise.withResolvers<void>();
  const ready = Promise.withResolvers<Request>();
  const delivered = Promise.withResolvers<void>();
  await page.route("**/api/v1/contacts/companies?**", async (route) => {
    if (new URL(route.request().url()).searchParams.get("search") !== "North")
      return route.continue();
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    ready.resolve(route.request());
    await release.promise;
    try {
      await route.fulfill({ response });
    } finally {
      delivered.resolve();
    }
  });
  await input.fill("N");
  await page.clock.runFor(100);
  await input.fill("No");
  await page.clock.runFor(100);
  await input.fill("North");
  await page.clock.runFor(199);
  expect(requests).toEqual([]);
  await page.clock.runFor(50);
  const request = await ready.promise;
  try {
    const aborted = page.waitForEvent("requestfailed", {
      predicate: (failed) => failed === request,
    });
    await input.fill("South");
    expect((await aborted).failure()?.errorText).toContain("ERR_ABORTED");
    expect(requests).toEqual(["North"]);
  } finally {
    release.resolve();
    await delivered.promise;
  }
  const settled = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname === "/api/v1/contacts/companies" && url.searchParams.get("search") === "South"
    );
  });
  await page.clock.runFor(200);
  expect((await settled).ok()).toBe(true);
});

test("leaving organization members or invitations aborts its Better Auth read", async ({
  account,
  client,
}) => {
  const user = await client(account);
  const { page } = user;
  for (const [section, endpoint] of [
    ["members", "get-full-organization"],
    ["invitations", "list-invitations"],
  ]) {
    await test.step(`leaving organization ${section} aborts its Better Auth read`, async () => {
      const ready = Promise.withResolvers<Request>();
      const release = Promise.withResolvers<void>();
      const delivered = Promise.withResolvers<void>();
      await page.route(`**/api/auth/organization/${endpoint}?**`, async (route) => {
        const response = await route.fetch();
        expect(response.ok()).toBe(true);
        ready.resolve(route.request());
        await release.promise;
        try {
          await route.fulfill({ response });
        } finally {
          delivered.resolve();
        }
      });
      await page.goto(`/settings/organization/${section}?workspaceId=${account.organizationId}`);
      const request = await ready.promise;
      try {
        const aborted = page.waitForEvent("requestfailed", {
          predicate: (failed) => failed === request,
        });
        await page.getByRole("link", { name: "CRM (Experimental)", exact: true }).click();
        expect((await aborted).failure()?.errorText).toContain("ERR_ABORTED");
      } finally {
        release.resolve();
        await delivered.promise;
      }
      await expect(page).toHaveURL(/\/crm/);
      await page.unroute(`**/api/auth/organization/${endpoint}?**`);
    });
  }
});
