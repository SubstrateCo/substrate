import { isolateContext } from "../../test-support/fixtures";
import { test } from "../../test-support/workspace-fixtures";
import { expect, type Locator, type Page } from "@playwright/test";

async function holdResponse(page: Page, pattern: string) {
  let received = false;
  const released = Promise.withResolvers<void>();
  await page.route(pattern, async (route) => {
    const response = await route.fetch();
    expect(response.ok(), "The held response comes from the real backend").toBe(true);
    received = true;
    await released.promise;
    await route.fulfill({ response });
  });
  return {
    async ready() {
      await expect
        .poll(() => received, {
          timeout: 30_000,
          message: `The real backend response for ${pattern} is held`,
        })
        .toBe(true);
    },
    async release() {
      released.resolve();
      await page.unrouteAll({ behavior: "wait" });
    },
  };
}

async function box(locator: Locator) {
  await expect(locator).toBeVisible();
  const bounds = await locator.boundingBox();
  expect(bounds, "The measured element has a visible footprint").not.toBeNull();
  return bounds!;
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test.describe(`standalone layout at ${viewport.width}px`, () => {
    test.use({ viewport });

    for (const platform of [
      {
        name: "available Windows installer",
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        supported: true,
      },
      {
        name: "unsupported Linux installer",
        userAgent:
          "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        supported: false,
      },
    ]) {
      test.describe(platform.name, () => {
        test.use({ userAgent: platform.userAgent });

        for (const path of ["/setup/complete", "/download"] as const) {
          test(`${path} resolves installer availability before showing the page`, async ({
            account,
            page,
            context,
          }, testInfo) => {
            test.setTimeout(60_000);
            await context.addCookies(account.state.cookies);
            const held = await holdResponse(page, "**/desktop/release");
            let pageTitle = viewport.width < 768 ? "Open Substrate" : "Substrate for desktop";
            if (path === "/setup/complete") pageTitle = "Your workspace is ready";
            const title = page.getByRole("heading", {
              level: 1,
              name: pageTitle,
              exact: true,
            });
            try {
              await page.goto(path, { waitUntil: "domcontentloaded" });
              await held.ready();
              await expect(
                title,
                "The page must not paint a guessed installer before release metadata arrives",
              ).toHaveCount(0);
              await page.waitForTimeout(700);
              await expect(title).toHaveCount(0);
            } finally {
              await held.release();
            }
            await expect(title).toBeVisible();
            const install = page.getByRole("region", {
              name: /^(Get the desktop app|Continue in your browser|The desktop app is coming soon)$/,
            });
            await expect(install).toHaveAttribute("aria-busy", "false");
            const primaryDownload = install
              .getByRole("link", { name: "Download for Windows", exact: true })
              .and(page.locator('[data-size="lg"]'));
            if (platform.supported) {
              await expect(primaryDownload).toBeVisible();
            } else {
              await expect(primaryDownload).toHaveCount(0);
              await expect(
                install.getByRole("link", { name: "Continue in browser", exact: true }),
              ).toBeVisible();
              if (viewport.width >= 768)
                await expect(
                  install.getByRole("heading", {
                    name: "The desktop app is coming soon",
                    exact: true,
                  }),
                ).toHaveCount(path === "/setup/complete" ? 1 : 0);
            }
            const following =
              path === "/setup/complete"
                ? page.getByRole("heading", { name: "Invite your team", exact: true })
                : page.getByRole("link", { name: "Create account", exact: true });
            await page.evaluate(() => document.fonts.ready);
            const before = { install: await box(install), following: await box(following) };
            await page.waitForTimeout(700);
            const after = { install: await box(install), following: await box(following) };
            await testInfo.attach("standalone-installer-geometry", {
              body: JSON.stringify(
                {
                  viewport,
                  platform: platform.name,
                  path,
                  releaseGated: true,
                  before,
                  after,
                },
                null,
                2,
              ),
              contentType: "application/json",
            });
            expect(
              Math.abs(after.install.height - before.install.height),
              "The initially resolved installer keeps its height",
            ).toBeLessThanOrEqual(1);
            expect(
              Math.abs(after.following.y - before.following.y),
              "Content below the resolved installer stays in place",
            ).toBeLessThanOrEqual(1);
          });
        }
      });
    }

    test("workspace loading keeps the create action and first choice in place", async ({
      account,
      client,
    }, testInfo) => {
      test.setTimeout(60_000);
      const { page } = await client(account);
      isolateContext(page);
      const held = await holdResponse(page, "**/api/auth/organization/list");
      const create = page.getByRole("button", { name: "Create a workspace", exact: true });
      const workspaces = page.getByRole("region", { name: "Your workspaces", exact: true });
      let before;
      try {
        await page.goto("/organizations");
        await held.ready();
        await expect(workspaces).toHaveAttribute("aria-busy", "true");
        await page.evaluate(() => document.fonts.ready);
        before = {
          create: await box(create),
          firstChoice: await box(workspaces.getByRole("button").first()),
        };
        await page.waitForTimeout(700);
      } finally {
        await held.release();
      }
      await expect(workspaces).toHaveAttribute("aria-busy", "false");
      await expect(workspaces.getByRole("button").first()).toBeEnabled();
      const after = {
        create: await box(create),
        firstChoice: await box(workspaces.getByRole("button").first()),
      };
      await testInfo.attach("standalone-workspace-chooser-geometry", {
        body: JSON.stringify({ viewport, before, after }, null, 2),
        contentType: "application/json",
      });
      for (const target of ["create", "firstChoice"] as const) {
        for (const dimension of ["x", "y", "height"] as const) {
          expect(
            Math.abs(after[target][dimension] - before![target][dimension]),
            `${target} keeps its ${dimension}`,
          ).toBeLessThanOrEqual(1);
        }
      }
      await create.click();
      await expect(page.getByLabel("Workspace name", { exact: true })).toBeFocused();
      await page.waitForTimeout(700);
    });
  });
}
