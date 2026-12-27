import { visit } from "../../test-support/fixtures";
import { test } from "../../test-support/workspace-fixtures";
import { parallelSteps } from "../viewports";
import { expect, type Page } from "@playwright/test";

const apps = (page: Page) => page.getByRole("navigation", { name: "Apps", exact: true });
const rail = (page: Page, name: string) =>
  apps(page).getByRole("link", { name: new RegExp(`^${name}(?:,|$)`) });

// Each step has its own page, so the steps run side by side.
test("app shortcuts navigate without overriding typing, and macOS can open search", async ({
  account,
  client,
}) => {
  await parallelSteps([
    [
      "the macOS search shortcut opens the search dialog",
      async () => {
        const user = await client(account);
        const { page } = user;
        await page.addInitScript(() => {
          Object.defineProperty(navigator, "platform", { get: () => "MacIntel" });
          Object.defineProperty(navigator, "userAgent", {
            get: () =>
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
          });
        });
        await visit(user);
        await page.keyboard.press("Meta+k");
        await expect(
          page.getByRole("combobox", { name: "Search workspace", exact: true }),
        ).toBeFocused();
      },
    ],
    [
      "workspace defaults to Messages and app shortcuts navigate except inside dialogs",
      async () => {
        const user = await client(account);
        const { page } = user;
        const since = user.events.length;
        await page.goto("/login?redirect=%2Flogin");
        await expect(page).toHaveURL(/\/messages(?:\?|$)/);
        await user.waitForEvent(
          since,
          (event) => event.type === "ready",
          "The workspace is connected",
        );
        await expect(rail(page, "Messages")).toHaveAttribute("aria-current", "page");
        await rail(page, "Messages").focus();
        await page.keyboard.press("g");
        await page.keyboard.press("t");
        await expect(page).toHaveURL(/\/tasks/);
        await expect(rail(page, "Tasks")).toHaveAttribute("aria-current", "page");
        await expect(rail(page, "Messages")).not.toHaveAttribute("aria-current");
        await page.keyboard.press("g");
        await page.keyboard.press("m");
        await expect(page).toHaveURL(/\/messages/);
        await expect(rail(page, "Messages")).toHaveAttribute("aria-current", "page");
        await page
          .getByRole("button", { name: `Signed in as ${account.name}`, exact: true })
          .press("Enter");
        const menu = page.getByRole("dialog", { name: "User actions" });
        await menu.getByRole("link", { name: "User settings", exact: true }).focus();
        await page.keyboard.press("g");
        await page.keyboard.press("t");
        await expect(menu).toBeVisible();
        await expect(page).toHaveURL(/\/messages/);
      },
    ],
    [
      "app shortcuts leave the search field and its own shortcuts alone",
      async () => {
        const user = await client(account);
        const { page } = user;
        await visit(user);
        const input = page.getByRole("combobox", { name: "Search workspace", exact: true });
        await page.keyboard.press("ControlOrMeta+k");
        await expect(input).toBeFocused();
        await page.keyboard.type("gt");
        await expect(input).toHaveValue("gt");
        await expect(page).toHaveURL(/\/messages/);

        const types = page.getByRole("tablist", { name: "Search type", exact: true });
        await expect(types.getByRole("tab", { name: "All", exact: true })).toHaveAttribute(
          "aria-selected",
          "true",
        );
        await page.keyboard.press("Control+Tab");
        await expect(types.getByRole("tab", { name: "Tasks", exact: true })).toHaveAttribute(
          "aria-selected",
          "true",
        );
        await page.keyboard.press("Control+Shift+Tab");
        await expect(types.getByRole("tab", { name: "All", exact: true })).toHaveAttribute(
          "aria-selected",
          "true",
        );
        await expect(input).toBeFocused();

        await page.keyboard.press("Escape");
        await expect(
          page.getByRole("dialog", { name: "Search workspace", exact: true }),
        ).toHaveCount(0);
        await rail(page, "Messages").focus();
        await page.keyboard.press("g");
        await page.keyboard.press("t");
        await expect(page).toHaveURL(/\/tasks/);
        await page.keyboard.press("ControlOrMeta+k");
        await expect(input).toBeFocused();

        await types.getByRole("tab", { name: "All", exact: true }).focus();
        await page.keyboard.press("Escape");
        await expect(types).toBeHidden();
        await expect(
          page.getByRole("dialog", { name: "Search workspace", exact: true }),
        ).toHaveCount(0);
      },
    ],
  ]);
});
