import { provisionVerifiedAccount } from "../../../server/integration/test-support/auth";
import { Mailpit } from "../../../server/integration/test-support/mailpit";
import { test } from "../test-support/fixtures";
import { captureScreenshot, capturingScreenshots } from "../test-support/screenshots";
import { expect } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.describe("desktop install presentation stays unchanged", () => {
  test.use({ viewport: { width: 1440, height: 900 }, hasTouch: false, isMobile: false });

  test("desktop download remains the first large action", async ({ page }) => {
    await page.goto("/download");
    await expect(
      page.getByRole("heading", { name: "Substrate for desktop", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Install Substrate for Windows, then sign in with the same account.", {
        exact: true,
      }),
    ).toBeVisible();
    const download = page.getByRole("link", { name: "Download for Windows", exact: true });
    const browser = page.getByRole("link", { name: "Continue in browser", exact: true });
    await expect(download).toBeVisible();
    await expect(browser).toBeVisible();
    expect((await download.boundingBox())!.y).toBeLessThan((await browser.boundingBox())!.y);
    expect((await download.boundingBox())!.height).toBeGreaterThan(
      (await browser.boundingBox())!.height,
    );
  });
});

test("public pages fit a phone, and mobile download puts the usable browser action before desktop installers", async ({
  page,
}) => {
  for (const path of [
    "/",
    "/login",
    "/signup",
    "/forgot-password",
    "/reset-password",
    "/download",
  ]) {
    await test.step(`mobile audit public ${path}`, async () => {
      await page.goto(path);
      await expect(page.getByRole("main")).toBeVisible();
      if (path === "/download") {
        await expect(
          page.getByRole("region", { name: "Continue in your browser", exact: true }),
        ).toHaveAttribute("aria-busy", "false");
      }
      await captureScreenshot(page, `mobile-public-${path.replaceAll("/", "") || "landing"}`, {
        fullPage: false,
      });
      expect
        .soft(await page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(390);
      const controls = page.getByRole("main").locator("input:visible, button:visible, a:visible");
      for (const control of await controls.all()) {
        const box = await control.boundingBox();
        expect.soft(box!.x, `${path} control starts on screen`).toBeGreaterThanOrEqual(0);
        expect.soft(box!.x + box!.width, `${path} control ends on screen`).toBeLessThanOrEqual(391);
      }
    });
  }

  await test.step("mobile download puts the usable browser action before desktop installers", async () => {
    const browser = page.getByRole("link", { name: "Continue in browser", exact: true });
    await expect(browser).toBeInViewport();
    expect((await browser.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect((await browser.boundingBox())!.y).toBeLessThan(
      (await page.getByRole("link", { name: "Download for Windows", exact: true }).boundingBox())!
        .y,
    );
  });
});

test("mobile audit onboarding workspace selection and setup", async ({ page, request }) => {
  test.setTimeout(60_000);
  const id = crypto.randomUUID();
  const email = `mobile-setup-${id}@example.test`;
  const password = `Mobile-${id}!`;
  // onboarding.spec covers the signup and verification UI; this audit starts signed in.
  await provisionVerifiedAccount({ request: page.request }, new Mailpit(request), {
    name: "Mobile reviewer",
    email,
    password,
  });
  await page.goto("/onboarding");
  await expect(page).toHaveURL(/\/onboarding/);
  await expect(page.getByLabel("Workspace name", { exact: true })).toBeVisible();
  await captureScreenshot(page, "mobile-public-onboarding", { fullPage: false });
  await page.getByLabel("Workspace name", { exact: true }).fill("Mobile design workspace");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await captureScreenshot(page, "mobile-public-onboarding-slug", { fullPage: false });
  await page.getByLabel("Workspace slug", { exact: true }).fill(`mobile-${id}`);
  await page.getByRole("button", { name: "Create workspace", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Your workspace is ready", exact: true }),
  ).toBeVisible();
  await captureScreenshot(page, "mobile-public-setup-complete", { fullPage: false });
  const browser = page.getByRole("link", { name: "Continue in browser", exact: true });
  await expect(browser).toBeInViewport();
  expect((await browser.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect((await browser.boundingBox())!.y).toBeLessThan(
    (await page.getByRole("link", { name: "Download for Windows", exact: true }).boundingBox())!.y,
  );
  const invite = page.getByRole("button", { name: "Send invitation", exact: true });
  // The phone setup page still offers team invitations.
  await expect(invite).toBeVisible();
  if (capturingScreenshots) {
    await invite.scrollIntoViewIfNeeded();
    await captureScreenshot(page, "mobile-public-setup-invite", { fullPage: false });
  }
  await page.getByRole("link", { name: "Workspaces", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Mobile design workspace", exact: true }),
  ).toBeVisible();
  await captureScreenshot(page, "mobile-public-workspaces", { fullPage: false });
  await page.getByRole("button", { name: "Create a workspace", exact: true }).click();
  await expect(page.getByLabel("Workspace name", { exact: true })).toBeVisible();
  await captureScreenshot(page, "mobile-public-workspaces-create", { fullPage: false });
});
