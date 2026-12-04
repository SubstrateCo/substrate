import { startLayoutShiftAudit } from "../../test-support/measurement/layout-shifts";
import { expect, test } from "@playwright/test";

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test.describe(`font loading at ${viewport.width}px`, () => {
    test.use({ viewport });
    for (const path of ["/login", "/forgot-password"]) {
      test(`${path} keeps its first painted text in place`, async ({ page }, testInfo) => {
        test.setTimeout(60_000);
        const audit = await startLayoutShiftAudit(page);
        const coverage = {
          route: path,
          readiness: false,
          interaction: "cold font loading",
          complete: false,
          error: null,
        };
        try {
          await page.goto(path, { timeout: 30_000, waitUntil: "domcontentloaded" });
          await expect(
            page.getByRole("heading", {
              name: path === "/login" ? "Sign in" : "Reset your password",
              exact: true,
            }),
          ).toBeVisible({ timeout: 30_000 });
          await audit.settle();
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
          await testInfo.attach("font-layout", {
            body: JSON.stringify({ viewport, ...metrics }, null, 2),
            contentType: "application/json",
          });
          if (process.env.LAYOUT_SHIFT_AUDIT_PHASE !== "before")
            expect(
              metrics.shifts.filter((entry) => !entry.hadRecentInput),
              "Cold font loading does not move painted form text",
            ).toHaveLength(0);
          coverage.complete = true;
        } finally {
          await audit.attach(testInfo, coverage);
        }
      });
    }
  });
}
