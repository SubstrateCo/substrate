import { test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("changing a password keeps the current device signed in while another device loses access", async ({
  account,
  client,
  freshSession,
}) => {
  const otherSession = await freshSession(account);
  const current = await client(account);
  const other = await client(otherSession);
  await visit(current, undefined, "/settings/user");
  await visit(other, undefined, "/settings/user");
  const page = current.page;
  await page.getByRole("button", { name: "Change password", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Change password", exact: true });
  const password = `Changed-${crypto.randomUUID()}!`;
  await dialog.getByLabel("Current password", { exact: true }).fill(account.password);
  await dialog.getByLabel("New password", { exact: true }).fill(password);
  await dialog.getByLabel("Confirm new password", { exact: true }).fill(password);
  await dialog.getByRole("button", { name: "Change password", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/settings\/user/);
  await expect
    .poll(async () => {
      const response = await other.page.request.get("/api/auth/get-session", {
        params: { disableCookieCache: true },
      });
      expect(response.ok()).toBe(true);
      return response.json();
    })
    .toBeNull();
  await other.page.reload();
  await expect(other.page).toHaveURL(/\/login/);
  await expect(other.page.getByRole("button", { name: "Change password" })).toHaveCount(0);
  await page.reload();
  await expect(page).toHaveURL(/\/settings\/user/);
  await expect(page.getByRole("button", { name: "Change password", exact: true })).toBeVisible();
});
