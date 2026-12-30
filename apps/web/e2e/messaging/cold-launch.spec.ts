import { conversation, post } from "../test-support/fixtures";
import { requestsOf } from "../test-support/measurement/request-measurement";
import { test } from "../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

for (const outcome of ["loads", "fails and retries", "fails immediately"] as const) {
  test(`cold Messages launch opens the shell when its directory ${outcome}`, async ({
    account,
    client,
  }) => {
    const channel = await conversation(account);
    const seeded = `Cold launch message ${channel.id}`;
    await post(account, "messaging/messages", { conversationId: channel.id, body: seeded });
    const user = await client(account);
    const { page } = user;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const measured = requestsOf(user);
    const held = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    let directoryReads = 0;
    let retry = false;
    const failDirectory = outcome !== "loads";
    if (!failDirectory) {
      const response = await account.request.get("/api/auth/get-session");
      expect(response.ok()).toBe(true);
      const { user } = await response.json();
      await page.addInitScript(
        ({ userId, organizationId, conversationId }) => {
          // Preserve this fixture value regardless of the init scripts' order.
          sessionStorage.setItem("e2e-storage-cleared", "true");
          localStorage.setItem(
            `substrate:${userId}:${organizationId}:messaging:last-conversation`,
            JSON.stringify(conversationId),
          );
        },
        { userId: user.id, organizationId: account.organizationId, conversationId: channel.id },
      );
    }
    await page.route(
      (url) => url.pathname === "/api/v1/messaging/conversations",
      async (route) => {
        directoryReads++;
        if (retry || (!failDirectory && directoryReads !== 1)) return route.continue();
        if (outcome !== "fails immediately") {
          const response = await route.fetch();
          expect(response.ok()).toBe(true);
          started.resolve();
          await held.promise;
          if (!failDirectory) return route.fulfill({ response });
        } else started.resolve();
        if (failDirectory)
          return route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({
              success: false,
              error: { code: "INTERNAL_ERROR", message: "Directory temporarily unavailable" },
            }),
          });
      },
    );
    try {
      const search = new URLSearchParams({ workspaceId: account.organizationId });
      if (failDirectory) search.set("conversationId", channel.id);
      await page.goto(failDirectory ? `/messages?${search}` : "/messages", {
        waitUntil: "domcontentloaded",
      });
      await started.promise;
      // Keep the directory held until the authenticated shell is usable, not just painted.
      const shell = page.locator("[data-workspace-shell]");
      await expect(shell.getByRole("navigation", { name: "Apps", exact: true })).toBeVisible();
      await shell.getByRole("button", { name: "Search", exact: true }).click();
      const searchInput = page.getByRole("combobox", { name: "Search workspace", exact: true });
      await expect(searchInput).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(searchInput).toHaveCount(0);
      held.resolve();

      if (failDirectory) {
        const error = page.getByRole("alert").filter({ hasText: "Couldn’t load conversations" });
        await expect(error).toBeVisible();
        const failed = await measured.take("directory-failed");
        const failedReads = failed.filter(
          (path) => path === "GET /api/v1/messaging/conversations",
        );
        if (outcome === "fails immediately") {
          // Keep fast prefetch failures within the original mount/reconciliation budget.
          expect(failedReads.length).toBeLessThanOrEqual(3);
          const idle = await measured.take("directory-error-idle");
          expect(idle).not.toContain("GET /api/v1/messaging/conversations");
        } else expect(failedReads).toHaveLength(1);
        retry = true;
        await error.getByRole("button", { name: "Try again", exact: true }).click();
        await expect(error).toHaveCount(0);
      }

      await expect(page.getByRole("article").filter({ hasText: seeded })).toBeVisible();
      const editor = page.getByRole("textbox", { name: /^Message / });
      await expect(editor).toBeEditable();
      await expect(page).toHaveURL(new RegExp(`conversationId=${channel.id}`));
      const ready = await measured.take(failDirectory ? "directory-retried" : "directory-ready");
      expect(
        ready.filter((path) => path === "GET /api/v1/messaging/conversations"),
      ).toHaveLength(1);
      const sent = `Ready composer ${channel.id}`;
      await editor.fill(sent);
      await editor.press("Enter");
      await expect(page.getByRole("article").filter({ hasText: sent })).toBeVisible();
      await expect(editor).toBeEmpty();
      expect(errors).toEqual([]);
    } finally {
      held.resolve();
    }
  });
}
