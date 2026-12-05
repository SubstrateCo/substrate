import { inviteMember, post, test, visit } from "../test-support/fixtures";
import { captureScreenshot, capturingScreenshots } from "../test-support/screenshots";
import { inboxDecision, inboxTasks } from "./inbox-fixtures";
import { expect } from "@playwright/test";

for (const layout of [
  { name: "desktop", viewport: { width: 1440, height: 900 } },
  { name: "mobile", viewport: { width: 390, height: 844 } },
]) {
  test.describe(`Inbox review ${layout.name}`, () => {
    test.use({
      viewport: layout.viewport,
      hasTouch: layout.name === "mobile",
      isMobile: layout.name === "mobile",
    });
    test.afterEach(async ({ actors }) => {
      await actors.member.request.post("/api/auth/organization/set-active", {
        data: { organizationId: actors.member.organizationId },
      });
      // Later specs in this worker find the shared member by its fixture name.
      await actors.member.request.post("/api/auth/update-user", {
        data: { name: actors.member.name },
      });
    });
    test("shows decisions, due work and grouped updates in both themes", async ({
      actors,
      account,
      client,
    }) => {
      test.setTimeout(120_000);
      await account.request.post("/api/auth/update-user", { data: { name: "Alex Morgan" } });
      await actors.member.request.post("/api/auth/update-user", { data: { name: "Maya Chen" } });
      const owner = { ...account, name: "Alex Morgan" };
      const invitation = await inviteMember(owner, actors.member.email);
      const accepted = await actors.member.request.post(
        "/api/auth/organization/accept-invitation",
        { data: { invitationId: invitation.id } },
      );
      expect(accepted.ok()).toBe(true);
      const activated = await actors.member.request.post("/api/auth/organization/set-active", {
        data: { organizationId: owner.organizationId },
      });
      expect(activated.ok()).toBe(true);
      const colleague = {
        ...actors.member,
        organizationId: owner.organizationId,
        name: "Maya Chen",
      };
      const [actorId] = await Promise.all([
        inboxTasks(owner, colleague),
        ...(["question", "approval", "recovery"] as const).map((kind) =>
          inboxDecision(owner, kind),
        ),
      ]);
      const channel = await post<{ id: string }>(owner, "messaging/conversations", {
        kind: "channel",
        name: "Design review",
        private: false,
        shareHistory: true,
        emails: [colleague.email],
      });
      const root = await post<{ id: string }>(owner, "messaging/messages", {
        conversationId: channel.id,
        body: "Review the new workspace navigation",
      });
      for (const body of [
        "The updated sidebar is ready for review.",
        "I checked the compact layout and adjusted the spacing.",
        "The navigation update is ready. Can you check the final spacing?",
      ])
        await post(colleague, "messaging/messages", {
          conversationId: channel.id,
          threadId: root.id,
          body,
        });
      await post(colleague, "messaging/messages", {
        conversationId: channel.id,
        body: `@[person:${actorId}] Could you confirm the launch date?`,
      });
      const dm = await post<{ id: string }>(owner, "messaging/conversations", {
        kind: "dm",
        emails: [colleague.email],
        shareHistory: true,
      });
      await post(colleague, "messaging/messages", {
        conversationId: dm.id,
        body: "Customer feedback is ready for your review.",
      });
      const user = await client(owner);
      const { page } = user;
      await visit(user, undefined, "/notifications");
      const inboxHeader = page
        .getByRole("region", { name: "Inbox", exact: true })
        .locator("header")
        .first();
      expect((await inboxHeader.boundingBox())!.height).toBeLessThanOrEqual(48);
      const decisions = page.getByRole("list", { name: "Pending decisions" });
      await expect(decisions.getByRole("listitem")).toHaveCount(3);
      await expect(
        page.getByRole("list", { name: "Tasks needing attention" }).getByRole("listitem"),
      ).toHaveCount(2);
      // The Inbox follows both color schemes. Only the theme class depends on the scheme, so a
      // normal run checks it for both and walks through once; review captures need both themes.
      for (const colorScheme of ["dark", "light"] as const) {
        await page.emulateMedia({ colorScheme });
        await expect(page.locator("html")).toHaveClass(colorScheme === "dark" ? /dark/ : /light/);
      }
      const colorSchemes = capturingScreenshots
        ? (["light", "dark"] as const)
        : (["light"] as const);
      for (const colorScheme of colorSchemes) {
        await page.emulateMedia({ colorScheme });
        await expect(page.locator("html")).toHaveClass(colorScheme === "dark" ? /dark/ : /light/);
        await captureScreenshot(page, `inbox-${layout.name}-focus-${colorScheme}`, {
          fullPage: false,
        });
        await decisions
          .getByRole("button", {
            name: "Which audience should get the launch announcement?",
            exact: true,
          })
          .click();
        await expect(page.getByRole("radio", { name: "All customers", exact: true })).toBeVisible();
        await captureScreenshot(page, `inbox-${layout.name}-question-${colorScheme}`, {
          fullPage: false,
        });
        await page.getByRole("button", { name: "Back to inbox", exact: true }).click();
        await decisions
          .getByRole("button", { name: "Allow access to the launch notes?", exact: true })
          .click();
        await expect(page.getByRole("button", { name: "Allow once", exact: true })).toBeVisible();
        await captureScreenshot(page, `inbox-${layout.name}-approval-${colorScheme}`, {
          fullPage: false,
        });
        await page.getByRole("button", { name: "Back to inbox", exact: true }).click();
        await decisions.getByRole("button", { name: "Review failed work", exact: true }).click();
        await expect(page.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
        await captureScreenshot(page, `inbox-${layout.name}-recovery-${colorScheme}`, {
          fullPage: false,
        });
        await page.getByRole("button", { name: "Back to inbox", exact: true }).click();
        await page
          .getByRole("list", { name: "Tasks needing attention" })
          .getByRole("button", { name: "Review the release checklist", exact: true })
          .click();
        await expect(page.getByRole("link", { name: "Open task", exact: true })).toBeVisible();
        await captureScreenshot(page, `inbox-${layout.name}-task-${colorScheme}`, {
          fullPage: false,
        });
        await page.getByRole("tab", { name: "Assigned", exact: true }).click();
        const assigned = page.getByRole("region", { name: "Assigned work", exact: true });
        await expect(
          assigned.getByRole("link", { name: /^Review the release checklist/ }),
        ).toBeVisible();
        await expect(assigned.getByRole("link", { name: /^Northwind renewal/ })).toBeVisible();
        await expect(assigned.getByRole("heading", { level: 2 })).toHaveText([
          "Overdue 1",
          "Today 1",
          "Next 7 days 2",
          "Later 1",
          "No date 1",
        ]);
        await captureScreenshot(page, `inbox-${layout.name}-assigned-${colorScheme}`, {
          fullPage: false,
        });
        await page.getByRole("tab", { name: "Updates", exact: true }).click();
        const list = page.getByRole("region", { name: "Notification activity" });
        await expect(list.getByLabel("3 new updates", { exact: true })).toBeVisible();
        for (const action of await list
          .getByRole("button", { name: "Mark as read", exact: true })
          .all()) {
          const box = (await action.boundingBox())!;
          expect(box.x + box.width).toBeLessThanOrEqual(layout.viewport.width);
        }
        await captureScreenshot(page, `inbox-${layout.name}-updates-${colorScheme}`, {
          fullPage: false,
        });
        await list.getByRole("button", { name: "Show all 3 updates", exact: true }).click();
        await expect(
          page.getByRole("list", { name: "Group events" }).getByRole("listitem"),
        ).toHaveCount(3);
        await captureScreenshot(page, `inbox-${layout.name}-group-${colorScheme}`, {
          fullPage: false,
        });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        await list.getByRole("button", { name: "Hide updates", exact: true }).click();
        await page.getByRole("tab", { name: /^Focus/ }).click();
      }
      await page.getByRole("tab", { name: "Updates", exact: true }).click();
      await page.getByRole("button", { name: "Mark all as read", exact: true }).click();
      await expect(
        page.getByRole("heading", { name: "You’re all caught up", exact: true }),
      ).toBeVisible();
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        await expect(page.locator("html")).toHaveClass(colorScheme === "dark" ? /dark/ : /light/);
        await captureScreenshot(page, `inbox-${layout.name}-caught-up-${colorScheme}`, {
          fullPage: false,
        });
      }
      await page.getByRole("tab", { name: /^Focus/ }).click();
      await expect(decisions.getByRole("listitem")).toHaveCount(3);
      await decisions
        .getByRole("button", {
          name: "Which audience should get the launch announcement?",
          exact: true,
        })
        .click();
      await page.getByRole("radio", { name: "Beta customers first", exact: true }).check();
      await page.getByRole("button", { name: "Submit", exact: true }).click();
      await expect(decisions.getByRole("listitem")).toHaveCount(2);
    });
  });
}
