import { Mailpit } from "../../../server/integration/test-support/mailpit";
import { signIn, signUp, verifyEmail } from "../test-support/auth";
import { inviteMember, test } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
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

for (const path of ["/", "/login", "/signup", "/forgot-password", "/reset-password", "/download"]) {
  test(`mobile audit public ${path}`, async ({ page }) => {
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

test("mobile download puts the usable browser action before desktop installers", async ({
  page,
}) => {
  await page.goto("/download");
  const browser = page.getByRole("link", { name: "Continue in browser", exact: true });
  await expect(browser).toBeInViewport();
  expect((await browser.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect((await browser.boundingBox())!.y).toBeLessThan(
    (await page.getByRole("link", { name: "Download for Windows", exact: true }).boundingBox())!.y,
  );
});

test("mobile audit signup verification onboarding workspace selection and setup", async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  const id = crypto.randomUUID();
  const email = `mobile-setup-${id}@example.test`;
  const password = `Mobile-${id}!`;
  await page.goto("/signup");
  await signUp(page, email, password, "Mobile reviewer");
  await expect(page).toHaveURL(/\/verify-email/);
  await captureScreenshot(page, "mobile-public-verify-email", { fullPage: false });
  await verifyEmail(page, request, email);
  await signIn(page, email, password);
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
  await invite.scrollIntoViewIfNeeded();
  await captureScreenshot(page, "mobile-public-setup-invite", { fullPage: false });
  await page.getByRole("link", { name: "Workspaces", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Mobile design workspace", exact: true }),
  ).toBeVisible();
  await captureScreenshot(page, "mobile-public-workspaces", { fullPage: false });
  await page.getByRole("button", { name: "Create a workspace", exact: true }).click();
  await expect(page.getByLabel("Workspace name", { exact: true })).toBeVisible();
  await captureScreenshot(page, "mobile-public-workspaces-create", { fullPage: false });
});

test("mobile audit password reset valid token and completion", async ({
  account,
  page,
  request,
}) => {
  await page.goto("/forgot-password");
  await page.getByLabel("Email", { exact: true }).fill(account.email);
  await page.getByRole("button", { name: "Send reset link", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Check your inbox", exact: true })).toBeVisible();
  await captureScreenshot(page, "mobile-public-reset-sent", { fullPage: false });
  await page.goto(
    await new Mailpit(request).link(
      account.email,
      "Reset your Substrate password",
      "/api/auth/reset-password",
    ),
  );
  await expect(page.getByLabel("New password", { exact: true })).toBeVisible();
  await captureScreenshot(page, "mobile-public-reset-form", { fullPage: false });
  const password = `Mobile-recovered-${crypto.randomUUID()}!`;
  await page.getByLabel("New password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Save new password", exact: true }).click();
  await expect(
    page.getByText("Your password was changed. You can now sign in.", { exact: true }),
  ).toBeVisible();
  await captureScreenshot(page, "mobile-public-reset-complete", { fullPage: false });
});

test("mobile audit invitation acceptance", async ({ account, actors, client }) => {
  await inviteMember(actors.sender, account.email);
  const user = await client(account);
  const invitation = await new Mailpit(account.request).link(
    account.email,
    `Join ${actors.sender.organizationName} on Substrate`,
    "/accept-invitation/",
  );
  await user.page.goto(invitation);
  await expect(
    user.page.getByRole("button", { name: "Accept invitation", exact: true }),
  ).toBeVisible();
  await captureScreenshot(user.page, "mobile-public-accept-invitation", { fullPage: false });
  await user.page.getByRole("button", { name: "Accept invitation", exact: true }).click();
  await expect(
    user.page.getByRole("heading", { name: "Your workspace is ready", exact: true }),
  ).toBeVisible();
  await captureScreenshot(user.page, "mobile-public-invitation-complete", { fullPage: false });
});
