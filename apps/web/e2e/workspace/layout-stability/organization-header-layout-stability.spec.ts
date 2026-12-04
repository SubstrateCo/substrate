import { inviteMember, test } from "../../test-support/fixtures";
import { expect, type Locator, type Page, type TestInfo } from "@playwright/test";

async function holdResponse(page: Page, pattern: string) {
  const received = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  await page.route(pattern, async (route) => {
    const response = await route.fetch();
    expect(response.ok(), "The held response comes from the real backend").toBe(true);
    received.resolve();
    await released.promise;
    await route.fulfill({ response });
  });
  return {
    ready: received.promise,
    async release() {
      released.resolve();
      await page.unrouteAll({ behavior: "wait" });
    },
  };
}

async function box(target: Locator) {
  await expect(target).toBeVisible();
  const bounds = await target.boundingBox();
  expect(bounds, "The measured content has a visible footprint").not.toBeNull();
  return bounds!;
}

async function expectStable(
  testInfo: TestInfo,
  before: Awaited<ReturnType<typeof box>>[],
  after: Awaited<ReturnType<typeof box>>[],
) {
  await testInfo.attach("organization-header-geometry", {
    body: JSON.stringify({ before, after }, null, 2),
    contentType: "application/json",
  });
  for (const [index, bounds] of before.entries()) {
    for (const dimension of ["x", "y", "width", "height"] as const) {
      expect
        .soft(
          Math.abs(bounds[dimension] - after[index]![dimension]),
          `Header region ${index + 1} keeps its ${dimension} after identity data loads`,
        )
        .toBeLessThanOrEqual(1);
    }
  }
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test.describe(`organization header layout at ${viewport.width}px`, () => {
    test.use({ viewport });

    test("members loading preserves the description, invite action, and results position", async ({
      account,
      client,
    }, testInfo) => {
      const { page } = await client(account);
      const held = await holdResponse(page, "**/api/auth/organization/get-full-organization?**");
      const header = page.locator('[data-slot="page-header"]').filter({
        has: page.getByRole("heading", { name: "Members", exact: true }),
      });
      const invite = page.getByRole("link", { name: "Invite people", exact: true });
      const results = page.locator('[data-slot="table-results"]');
      const loading = page.getByRole("status").filter({ hasText: "Loading members" });
      let before;
      let resultsBefore;
      try {
        await page.goto(`/settings/organization/members?workspaceId=${account.organizationId}`);
        await held.ready;
        await expect(loading).toHaveCount(1);
        await page.evaluate(() => document.fonts.ready);
        before = await Promise.all([box(header), box(invite)]);
        resultsBefore = await box(results);
      } finally {
        await held.release();
      }
      await expect(loading).toHaveCount(0);
      await expect(
        results.getByText(account.email, { exact: true }).filter({ visible: true }),
      ).toBeVisible();
      await expectStable(testInfo, before, await Promise.all([box(header), box(invite)]));
      const resultsAfter = await box(results);
      expect(
        Math.abs(resultsAfter.y - resultsBefore.y),
        "The member results stay below the same header footprint",
      ).toBeLessThanOrEqual(1);
    });

    test("invitation identity loading preserves the card header and body start", async ({
      account,
      actors,
      client,
    }, testInfo) => {
      const invitation = await inviteMember(actors.sender, account.email);
      const { page } = await client(account);
      const held = await holdResponse(page, "**/api/auth/organization/get-invitation?**");
      const header = page.locator('[data-slot="card-header"]');
      const body = page.locator('[data-slot="card-content"]');
      const description = page.locator('[data-slot="card-description"]');
      let before;
      let bodyBefore;
      try {
        await page.goto(`/accept-invitation/${invitation.id}`);
        await held.ready;
        await expect(
          page.getByRole("status", { name: "Loading invitation", exact: true }),
        ).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        before = await Promise.all([box(header), box(description)]);
        bodyBefore = await box(body);
      } finally {
        await held.release();
      }
      await expect(
        page.getByRole("button", { name: "Accept invitation", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText(`Invited email: ${account.email}`, { exact: true }),
      ).toBeVisible();
      await expectStable(testInfo, before, await Promise.all([box(header), box(description)]));
      const bodyAfter = await box(body);
      expect(
        Math.abs(bodyAfter.y - bodyBefore.y),
        "Invitation details replace loading content without moving the body start",
      ).toBeLessThanOrEqual(1);
    });
  });
}
