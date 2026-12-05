import { createCrm } from "../../../server/integration/test-support/crm";
import { test } from "../test-support/workspace-fixtures";
import { expect } from "@playwright/test";
import { z } from "zod";

function heldResponse() {
  return {
    ready: Promise.withResolvers<void>(),
    release: Promise.withResolvers<void>(),
    delivered: Promise.withResolvers<void>(),
  };
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
  { width: 320, height: 480 },
]) {
  test.describe(`search panel stability ${viewport.width}x${viewport.height}`, () => {
    test.use({
      viewport,
      hasTouch: viewport.width < 768,
      isMobile: viewport.width < 768,
    });

    test("loading rows stay inert, and loading, results, empty tabs and scrolling keep the footer anchored", async ({
      account,
      client,
    }, testInfo) => {
      test.setTimeout(45_000);
      const name = "Stable layout search customer";
      const scrollQuery = "Scrollable layout customer";
      // Searched only once, so Enter acts on results that just replaced the loading rows.
      const keyboardName = "Keyboard opened search customer";
      await createCrm(account, { action: "createCompany", name });
      await createCrm(account, { action: "createCompany", name: keyboardName });
      await Promise.all(
        Array.from({ length: 12 }, (_, index) =>
          createCrm(account, { action: "createCompany", name: `${scrollQuery} ${index}` }),
        ),
      );
      const { page } = await client(account);
      const responses = { all: heldResponse(), channel: heldResponse(), keyboard: heldResponse() };
      await page.route("**/api/v1/context/search", async (route) => {
        const input = z
          .object({ query: z.string(), kind: z.string() })
          .parse(route.request().postDataJSON());
        const keyboard = input.query === keyboardName && input.kind === "all";
        if (
          !keyboard &&
          (input.query !== name || (input.kind !== "all" && input.kind !== "channel"))
        )
          return route.continue();
        let held = responses.channel;
        if (keyboard) held = responses.keyboard;
        else if (input.kind === "all") held = responses.all;
        const response = await route.fetch();
        expect(response.ok(), "The held search uses a real successful backend response").toBe(true);
        held.ready.resolve();
        await held.release.promise;
        try {
          await route.fulfill({ response });
        } finally {
          held.delivered.resolve();
        }
      });
      try {
        await page.goto(`/contacts?workspaceId=${account.organizationId}`);
        await expect(
          page
            .getByTestId("contacts-content")
            .getByRole("heading", { name: "Contacts", exact: true }),
        ).toBeVisible();
        const input = page.getByRole("combobox", { name: "Search workspace", exact: true });
        if (!(await input.isVisible()))
          await page
            .getByRole("navigation", { name: "Apps", exact: true })
            .getByRole("button", { name: "Search", exact: true })
            .click();
        await input.fill(name);
        await responses.all.ready.promise;
        const panel = page.getByRole("region", { name: "Workspace search", exact: true });
        const list = panel.getByRole("listbox", { name: "Search results", exact: true });
        const footer = panel.locator("footer");
        const close = panel.getByRole("button", { name: "Close", exact: true });
        const geometry = async () => ({
          panel: await panel.boundingBox(),
          list: await list.boundingBox(),
          footer: await footer.boundingBox(),
          close: viewport.width < 768 ? await close.boundingBox() : null,
        });
        const status = panel.getByRole("status");
        await expect(status).toContainText("Searching workspace");
        await expect(status.locator('[data-slot="skeleton"]').first()).toBeVisible();
        // Loading rows are inert until real results can be opened.
        await expect(status.getByRole("link")).toHaveCount(0);
        await expect(status.getByRole("button")).toHaveCount(0);
        await expect(panel.getByRole("option")).toHaveCount(0);
        await page.evaluate(() => document.fonts.ready);
        const loading = await geometry();
        const firstLoadingRow = await status
          .locator(':scope > [aria-hidden="true"] > div')
          .first()
          .boundingBox();
        expect(firstLoadingRow).not.toBeNull();
        responses.all.release.resolve();
        await responses.all.delivered.promise;
        const result = panel.getByRole("link", { name: `Company: ${name}`, exact: true });
        await expect(result).toBeVisible();
        await expect(footer).toContainText("1 result");
        const results = await geometry();
        expect(results, "One result does not shrink the loading viewport or move Close").toEqual(
          loading,
        );
        const firstResultRow = await list.getByRole("option").first().boundingBox();
        expect(firstResultRow).not.toBeNull();
        expect(
          firstResultRow!.y,
          "The first result replaces the first loading row at the same vertical origin",
        ).toBe(firstLoadingRow!.y);

        await panel.getByRole("tab", { name: "Channels", exact: true }).click();
        await responses.channel.ready.promise;
        await expect(panel.getByRole("status")).toContainText("Searching workspace");
        const tabLoading = await geometry();
        expect(tabLoading).toEqual(loading);
        responses.channel.release.resolve();
        await responses.channel.delivered.promise;
        await expect(panel.getByText(`No results for “${name}”`, { exact: true })).toBeVisible();
        await expect(footer).toContainText("0 results");
        const empty = await geometry();
        expect(empty, "An empty tab keeps the same bounded viewport and footer").toEqual(loading);

        await panel.getByRole("tab", { name: "All", exact: true }).click();
        await input.fill(scrollQuery);
        const scrollResults = panel.getByRole("link", {
          name: new RegExp(`^Company: ${scrollQuery}`),
        });
        await expect(scrollResults).toHaveCount(12);
        expect(
          await list.evaluate((element) => element.scrollHeight > element.clientHeight),
          "Many results scroll inside the bounded results area",
        ).toBe(true);
        await scrollResults.last().scrollIntoViewIfNeeded();
        await expect(scrollResults.last()).toBeInViewport();
        expect(await list.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
        const scrolled = await geometry();
        expect(scrolled, "Scrolling results does not move the footer").toEqual(loading);
        await expect(footer).toBeInViewport();
        if (viewport.width < 768) await expect(close).toBeInViewport();
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          "The bounded panel does not create horizontal page overflow",
        ).toBe(true);
        await testInfo.attach("search-layout-stability", {
          contentType: "application/json",
          body: JSON.stringify({
            viewport,
            loading,
            loaded: results,
            tabLoading,
            empty,
            scrolled,
            firstLoadingRow,
            firstResultRow,
          }),
        });
        if (viewport.width >= 768) {
          // The first real result opens from the keyboard right after it replaces the
          // inert loading rows, and the panel closes.
          await input.fill(keyboardName);
          await responses.keyboard.ready.promise;
          await expect(status).toContainText("Searching workspace");
          await expect(status.locator('[data-slot="skeleton"]').first()).toBeVisible();
          await expect(status.getByRole("link")).toHaveCount(0);
          await expect(panel.getByRole("option")).toHaveCount(0);
          responses.keyboard.release.resolve();
          await responses.keyboard.delivered.promise;
          await expect(
            panel.getByRole("link", { name: `Company: ${keyboardName}`, exact: true }),
          ).toBeVisible();
          await input.press("Enter");
          await expect(
            page.getByRole("heading", { name: keyboardName, exact: true }),
          ).toBeVisible();
          await expect(panel).toBeHidden();
        }
      } finally {
        responses.all.release.resolve();
        responses.channel.release.resolve();
        responses.keyboard.release.resolve();
      }
    });
  });
}
