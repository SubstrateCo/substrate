import { startLayoutShiftAudit } from "../../test-support/measurement/layout-shifts";
import { expect, test, type Browser, type TestInfo } from "@playwright/test";

async function checkColdFontLoading(
  browser: Browser,
  baseURL: string | undefined,
  viewport: { width: number; height: number },
  path: "/login" | "/forgot-password",
  font: "throttled" | "held",
  testInfo: TestInfo,
) {
  const context = await browser.newContext({ baseURL, viewport, reducedMotion: "reduce" });
  const page = await context.newPage();
  const audit = await startLayoutShiftAudit(page);
  const coverage = {
    route: path,
    readiness: false,
    interaction: `cold ${font} font loading at ${viewport.width}px`,
    complete: false,
    error: null,
  };
  // A held font arrives only after the form has painted with the fallback, so the swap is late.
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  let held = 0;
  if (font === "held")
    await page.route("**/*.woff2", async (route) => {
      held += 1;
      await released;
      await route.continue();
    });
  try {
    await page.goto(path, { timeout: 30_000, waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", {
        name: path === "/login" ? "Sign in" : "Reset your password",
        exact: true,
      }),
    ).toBeVisible({ timeout: 30_000 });
    if (font === "held") {
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      expect(held, `${path}: the font request is held`).toBeGreaterThan(0);
      expect(
        await page.evaluate(() => document.fonts.check('16px "Geist Variable"')),
        `${path}: the form paints before the font loads`,
      ).toBe(false);
      release();
    }
    await audit.settle();
    expect(
      await page.evaluate(() => document.fonts.check('16px "Geist Variable"')),
      `${path}: the font has loaded`,
    ).toBe(true);
    coverage.readiness = true;
    const metrics = await page.evaluate(() => ({
      shifts: window.layoutShiftAudit.shifts,
      fonts: performance
        .getEntriesByType("resource")
        .filter((entry) => entry.name.endsWith(".woff2"))
        .map((entry) => ({ start: entry.startTime, end: entry.startTime + entry.duration })),
      paints: performance
        .getEntriesByType("paint")
        .map((entry) => ({ name: entry.name, time: entry.startTime })),
    }));
    await testInfo.attach(`font-layout-${font}-${viewport.width}${path.replaceAll("/", "-")}`, {
      body: JSON.stringify({ viewport, ...metrics }, null, 2),
      contentType: "application/json",
    });
    if (process.env.LAYOUT_SHIFT_AUDIT_PHASE !== "before")
      expect(
        metrics.shifts.filter((entry) => !entry.hadRecentInput),
        `${path} at ${viewport.width}px: cold ${font} font loading does not move painted form text`,
      ).toHaveLength(0);
    coverage.complete = true;
  } finally {
    release();
    await audit.attach(testInfo, coverage);
    await context.close();
  }
}

// Each cold load has its own browser context, so the throttled loads run side by side.
test("login and password reset keep their first painted text in place while fonts load", async ({
  browser,
  baseURL,
}, testInfo) => {
  test.setTimeout(60_000);
  const results = await Promise.allSettled(
    [
      { width: 390, height: 844 },
      { width: 1440, height: 900 },
    ].flatMap((viewport) =>
      (["/login", "/forgot-password"] as const).flatMap((path) =>
        (["throttled", "held"] as const).map((font) =>
          checkColdFontLoading(browser, baseURL, viewport, path, font, testInfo),
        ),
      ),
    ),
  );
  for (const result of results) if (result.status === "rejected") throw result.reason;
});
