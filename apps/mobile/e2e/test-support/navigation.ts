import { themes } from "@substrate/design-tokens";

import { captureScreenshot } from "./capture";
import type { ReviewWorkspace } from "./fixtures";
import { expect, type Page, type TestInfo } from "@playwright/test";

export async function signIn(page: Page, info: TestInfo, workspace: ReviewWorkspace) {
  await page.goto("/");
  await page.getByLabel("Email", { exact: true }).fill(workspace.email);
  await page.getByLabel("Password", { exact: true }).fill(workspace.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const openWorkspace = page.getByRole("button", {
    name: `Open ${workspace.name}'s test workspace`,
    exact: true,
  });
  await expect(page.getByTestId("app-shell").or(openWorkspace)).toBeVisible();
  if (await openWorkspace.isVisible()) {
    await captureScreenshot(page, info, "workspace-picker");
    await openWorkspace.click();
  }
  await expect(page.getByTestId("app-shell")).toBeVisible();
  const nextTheme = info.project.use.colorScheme === "dark" ? "Use light theme" : "Use dark theme";
  await openApps(page);
  const toggle = page.getByTestId("theme-toggle");
  if ((await toggle.getAttribute("aria-label")) !== nextTheme) await toggle.click();
  await expect(toggle).toHaveAttribute("aria-label", nextTheme);
  await closeApps(page);
  await expectThemeBackground(page, info.project.use.colorScheme === "dark" ? "dark" : "light");
}

async function expectThemeBackground(page: Page, scheme: "light" | "dark") {
  const expected = themes[scheme].surface;
  await expect
    .poll(() =>
      page.getByTestId("app-shell").evaluate((shell, background) => {
        const probe = document.createElement("div");
        probe.style.backgroundColor = background;
        document.body.append(probe);
        const expectedColor = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return getComputedStyle(shell).backgroundColor === expectedColor;
      }, expected),
    )
    .toBe(true);
}

/** Opens the Apps sheet from the tab bar: workspace switcher, theme, every app and Settings. */
export async function openApps(page: Page) {
  await page.getByTestId("nav-apps").click();
  await expect(page.getByTestId("apps-sheet")).toBeVisible();
}

/** Closes the Apps sheet by tapping its backdrop above the sheet. */
export async function closeApps(page: Page) {
  await page.mouse.click(8, 8);
  await expect(page.getByTestId("apps-sheet")).toBeHidden();
}

/** Opens the workspace picker through the Apps sheet's switcher row. */
export async function openWorkspaceMenu(page: Page) {
  await openApps(page);
  await page.getByTestId("workspace-menu").click();
}

/** The active workspace's name, as the Apps sheet's switcher row names it. */
export async function expectWorkspace(page: Page, name: string) {
  await openApps(page);
  await expect(page.getByTestId("workspace-menu")).toHaveAttribute(
    "aria-label",
    `Workspace: ${name}`,
  );
  await closeApps(page);
}

/** Opens an app from the Apps sheet, where the apps without a tab live. */
export async function openApp(page: Page, id: string) {
  await openApps(page);
  await page.getByTestId(`apps-${id}`).click();
}

/** Returns from a record screen to the screen that pushed it. */
export async function closePanel(page: Page) {
  const screen = page.getByTestId("record-screen").last();
  await screen.getByRole("button", { name: /^Close / }).click();
  await expect(page.getByTestId("record-screen")).toHaveCount(0);
}
