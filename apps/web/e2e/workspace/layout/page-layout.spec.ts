import { createCrm } from "../../../../server/integration/test-support/crm";
import { conversation, post, visit } from "../../test-support/fixtures";
import { test } from "../../test-support/workspace-fixtures";
import { parallelSteps } from "../viewports";
import { expect } from "@playwright/test";

const widths = [1440, 390];

// Each step has its own page, so the steps run side by side. All records exist before any page
// opens, so none arrive live.
test("project tabs, filters, and collection actions stay reachable while content scrolls or sections switch", async ({
  account,
  client,
}) => {
  await createCrm(account, { action: "createContact", displayName: "Maya Chen" });
  await createCrm(account, { action: "createCompany", name: "Northstar Labs" });
  const project = await post<{ id: string }>(account, "tasks/mutations", {
    organizationId: account.organizationId,
    action: "createProject",
    name: "Long project",
  });
  await Promise.all(
    Array.from({ length: 40 }, (_, index) =>
      post(account, "tasks/mutations", {
        organizationId: account.organizationId,
        action: "createTask",
        projectEntityId: project.id,
        title: `Scroll task ${String(index).padStart(2, "0")}`,
      }),
    ),
  );
  await parallelSteps([
    [
      "section navigation keeps collection actions reachable when switching sections and resizing",
      async () => {
        const user = await client(account);
        const { page } = user;
        await page.setViewportSize({ width: 320, height: 844 });
        await visit(user, undefined, "/contacts", { section: "people" });
        const navigation = page.getByRole("navigation", {
          name: "Contacts sections",
          exact: true,
        });
        await expect(
          navigation.getByRole("button", { name: "New contact", exact: true }),
        ).toBeInViewport();
        await navigation.getByRole("button", { name: "New contact", exact: true }).click();
        await expect(page.getByRole("dialog", { name: "New contact", exact: true })).toBeVisible();
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
        await navigation
          .getByRole("button", { name: "Contacts sections: People", exact: true })
          .click();
        await page.getByRole("menuitem", { name: "Companies", exact: true }).click();
        await expect(page.getByRole("link", { name: "Northstar Labs", exact: true })).toBeVisible();
        await expect(
          navigation.getByRole("button", { name: "New contact", exact: true }),
        ).toHaveCount(0);
        await expect(
          navigation.getByRole("button", { name: "New company", exact: true }),
        ).toBeInViewport();
        await page.setViewportSize({ width: 900, height: 900 });
        await expect(navigation).toHaveCount(0);
        await expect(
          page
            .getByRole("complementary", { name: "Contacts", exact: true })
            .getByRole("link", { name: "Companies", exact: true }),
        ).toHaveAttribute("aria-current", "page");
        const create = page.getByRole("button", { name: "New company", exact: true });
        await expect(create).toHaveCount(1);
        await expect(create).toBeInViewport();
        await page.setViewportSize({ width: 390, height: 844 });
        await navigation.getByRole("button", { name: "New company", exact: true }).click();
        await expect(page.getByRole("dialog", { name: "New company", exact: true })).toBeVisible();
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        ).toBe(true);
      },
    ],
    [
      "task body scrolling keeps the project tabs and filters fixed",
      async () => {
        await parallelSteps(
          widths.map((width) => [
            `task body scrolling keeps the project tabs and filters fixed at ${width}px`,
            async () => {
              const user = await client(account);
              const { page } = user;
              await page.setViewportSize({ width, height: 844 });
              await visit(user, undefined, "/tasks", { projectId: project.id });
              const rows = page.getByRole("button", { name: /^Not started: Scroll task/ });
              await expect(rows).toHaveCount(40);
              const last = rows.last();
              await expect(last).not.toBeInViewport();
              const tab = page.getByRole("tab", { name: "Tasks", exact: true });
              const filter = page.getByRole("button", { name: "Filter", exact: true });
              const tabTop = (await tab.boundingBox())!.y;
              const filterTop = (await filter.boundingBox())!.y;
              await rows.first().hover();
              await page.mouse.wheel(0, 5000);
              await expect(last).toBeInViewport();
              expect((await tab.boundingBox())!.y).toBe(tabTop);
              expect((await filter.boundingBox())!.y).toBe(filterTop);
              await expect(
                page.getByRole("button", { name: "New task", exact: true }),
              ).toBeInViewport();
              await page
                .getByRole("radiogroup", { name: "Task view", exact: true })
                .getByRole("radio", { name: "Board", exact: true })
                .click();
              await expect(
                page.getByRole("region", { name: "Task board", exact: true }),
              ).toBeInViewport();
              await expect(tab).toBeInViewport();
              expect(
                await page.evaluate(
                  () => document.documentElement.scrollWidth <= window.innerWidth,
                ),
              ).toBe(true);
            },
          ]),
        );
      },
    ],
  ]);
});

test("message content scrolling keeps the header and composer fixed", async ({
  account,
  client,
}) => {
  const channel = await conversation(account);
  // Batches keep message 0 in the first screen and message 34 in the last screen.
  for (let batch = 0; batch < 35; batch += 5)
    await Promise.all(
      Array.from({ length: 5 }, (_, offset) =>
        post(account, "messaging/messages", {
          conversationId: channel.id,
          body: `Scroll message ${batch + offset}`,
        }),
      ),
    );
  await parallelSteps(
    widths.map((width) => [
      `message content scrolling keeps the header and composer fixed at ${width}px`,
      async () => {
        const user = await client(account);
        const { page } = user;
        await page.setViewportSize({ width, height: 844 });
        await visit(user, channel.id);
        const log = page.getByRole("log", { name: "Messages", exact: true });
        const first = log.getByText("Scroll message 0", { exact: true });
        const last = log.getByText("Scroll message 34", { exact: true });
        const heading = page.getByRole("heading", { name: channel.name, exact: true });
        const composer = page.getByRole("textbox", { name: /^Message / });
        await expect(last).toBeInViewport();
        await expect(first).not.toBeInViewport();
        const headerTop = (await heading.boundingBox())!.y;
        const composerTop = (await composer.boundingBox())!.y;
        await log.evaluate((element) => {
          element.scrollTop = 0;
        });
        await expect(first).toBeInViewport();
        await expect(last).not.toBeInViewport();
        expect((await heading.boundingBox())!.y).toBe(headerTop);
        expect((await composer.boundingBox())!.y).toBe(composerTop);
        await expect(composer).toBeInViewport();
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        ).toBe(true);
      },
    ]),
  );
});
