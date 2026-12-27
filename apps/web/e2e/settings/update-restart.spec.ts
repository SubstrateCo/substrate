import { compatibilityPolicy } from "@substrate/contracts/compatibility";
import type { DesktopUpdateStatus } from "@substrate/contracts/desktop/updates-ipc";

import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("restart feedback blocks repeat actions during shutdown and recovers from failure", async ({
  account,
  client,
}) => {
  const user = await client(account);
  await user.page.addInitScript((policy) => {
    Object.defineProperty(window, "requestAuth", { value: async () => {} });
    Object.defineProperty(window, "substrateCompatibility", {
      value: {
        onChange: () => () => {},
        get: async () => ({ status: "compatible", policy }),
        check: async () => ({ status: "compatible", policy }),
      },
    });
    let status: DesktopUpdateStatus = {
      appVersion: "0.1.0",
      install: "automatic",
      state: { status: "ready", version: "0.2.0" },
    };
    const listeners = new Set<(value: DesktopUpdateStatus) => void>();
    let prepare: (() => boolean | Promise<boolean>) | undefined;
    let installs = 0;
    let installing = false;
    Object.defineProperty(window, "substrateUpdates", {
      value: {
        get: async () => status,
        onChange: (listener: (value: DesktopUpdateStatus) => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        onPrepare: (callback: () => boolean | Promise<boolean>) => {
          prepare = callback;
          return () => {
            prepare = undefined;
          };
        },
        checkForUpdates: async () => status,
        openDownloadPage: async () => {},
        installNow: async () => {
          document.documentElement.dataset.updateAttempts = String(
            Number(document.documentElement.dataset.updateAttempts ?? 0) + 1,
          );
          if (installing || !prepare) return;
          installing = true;
          if (!(await prepare())) {
            installing = false;
            return;
          }
          document.documentElement.dataset.updateInstalls = String(++installs);
          status = { ...status, state: { status: "installing", version: "0.2.0" } };
          for (const listener of listeners) listener(status);
          await new Promise<void>((resolve) => {
            window.addEventListener(
              "test-install-failed",
              () => {
                status = { ...status, state: { status: "error" } };
                installing = false;
                for (const listener of listeners) listener(status);
                resolve();
              },
              { once: true },
            );
          });
        },
      },
    });
  }, compatibilityPolicy);
  await user.page.goto(`/settings/user?workspaceId=${account.organizationId}`);
  await expect(user.page.getByLabel("Full name", { exact: true })).toBeVisible();
  await user.page.getByLabel("Full name", { exact: true }).fill("Unsaved name");
  await user.page.getByRole("button", { name: "Restart to update", exact: true }).click();
  const discard = user.page.getByRole("dialog", { name: "Discard unsaved drafts?" });
  await expect(discard).toBeVisible();
  await expect(user.page.getByRole("dialog", { name: "Restarting to update" })).toHaveCount(0);
  await discard.getByRole("button", { name: "Keep drafts" }).click();
  await expect(user.page.locator("html")).not.toHaveAttribute("data-update-installs");
  await expect(user.page.getByLabel("Full name", { exact: true })).toHaveValue("Unsaved name");
  await user.page.getByRole("button", { name: "Discard", exact: true }).click();
  await user.page.goto(`/settings/user/preferences?workspaceId=${account.organizationId}`);
  const updates = user.page.getByRole("region", { name: "Updates", exact: true });
  await updates.getByRole("button", { name: "Restart to update" }).click();
  const dialog = user.page.getByRole("dialog", { name: "Restarting to update" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("status")).toContainText("Stopping agents");
  await expect(dialog).toContainText("Substrate will close and reopen with version 0.2.0");
  await user.page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button")).toHaveCount(0);
  await expect(user.page.locator("html")).toHaveAttribute("data-update-attempts", "1");
  await expect(user.page.locator("html")).toHaveAttribute("data-update-installs", "1");
  await user.page.evaluate(() => window.dispatchEvent(new Event("test-install-failed")));
  await expect(dialog).toHaveCount(0);
  await expect(updates).toContainText("Couldn’t finish the update");
  await expect(updates.getByRole("button", { name: "Check for updates" })).toBeEnabled();
});
