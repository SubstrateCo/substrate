import { isolateContext } from "./fixtures";
import type { Page } from "@playwright/test";

/**
 * Answers link-title lookups in the browser with fixed titles, so the server never fetches the
 * public sites. Links without a title here get none and keep their own label.
 */
export async function fixedLinkTitles(page: Page, titles: Partial<Record<string, string>>) {
  isolateContext(page);
  await page.route("**/api/v1/links/metadata", (route) =>
    route.fulfill({
      json: {
        success: true,
        data: { title: titles[route.request().postDataJSON().href] ?? null },
      },
    }),
  );
}
