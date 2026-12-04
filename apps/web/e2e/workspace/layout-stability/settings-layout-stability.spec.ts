import { test } from "../../test-support/workspace-fixtures";
import { expect, type Locator, type Page, type TestInfo } from "@playwright/test";

async function holdResponses(page: Page, patterns: string[]) {
  const release = Promise.withResolvers<void>();
  const received = patterns.map(() => Promise.withResolvers<void>());
  await Promise.all(
    patterns.map((pattern, index) =>
      page.route(pattern, async (route) => {
        const response = await route.fetch();
        expect(response.ok(), "The held settings response comes from the real backend").toBe(true);
        received[index]!.resolve();
        await release.promise;
        await route.fulfill({ response });
      }),
    ),
  );
  return {
    ready: Promise.all(received.map((response) => response.promise)),
    async close() {
      release.resolve();
      await page.unrouteAll({ behavior: "wait" });
    },
  };
}

async function geometry(origin: Locator, targets: Locator[]) {
  const frame = await origin.boundingBox();
  expect(frame, "The settings content is rendered").not.toBeNull();
  return Promise.all(
    targets.map(async (target) => {
      const box = await target.boundingBox();
      expect(box, "The measured settings region is rendered").not.toBeNull();
      return {
        x: box!.x - frame!.x,
        y: box!.y - frame!.y,
        width: box!.width,
        height: box!.height,
      };
    }),
  );
}

async function expectStable(
  testInfo: TestInfo,
  loading: Awaited<ReturnType<typeof geometry>>,
  loaded: Awaited<ReturnType<typeof geometry>>,
) {
  await testInfo.attach("settings-layout-geometry", {
    body: JSON.stringify({ loading, loaded }, null, 2),
    contentType: "application/json",
  });
  for (const [index, box] of loading.entries()) {
    for (const property of ["x", "y", "width", "height"] as const) {
      expect
        .soft(
          Math.abs(box[property] - loaded[index]![property]),
          `Settings region ${index + 1} keeps its ${property} when loading completes`,
        )
        .toBeLessThanOrEqual(1);
    }
  }
}

async function readableFrame(page: Page) {
  // Leave each held/loaded state readable in E2E_RECORD_VIDEO recordings.
  await page.waitForTimeout(700);
}

for (const screen of [
  { name: "desktop", viewport: { width: 1440, height: 900 } },
  { name: "mobile", viewport: { width: 390, height: 844 } },
] as const) {
  test.describe(screen.name, () => {
    test.use({ viewport: screen.viewport });

    test("organization name loading preserves the logo position", async ({
      account,
      client,
    }, testInfo) => {
      const user = await client(account);
      const held = await holdResponses(user.page, [
        "**/api/auth/organization/get-full-organization?**",
      ]);
      const content = user.page.locator('[data-slot="settings-content"]');
      const name = user.page.getByRole("region", { name: "Name", exact: true });
      const logo = user.page.getByRole("heading", { name: "Logo", exact: true });
      let loading: Awaited<ReturnType<typeof geometry>>;
      try {
        await user.page.goto(`/settings/organization?workspaceId=${account.organizationId}`);
        await held.ready;
        await expect(
          user.page.getByRole("status", { name: "Loading organization name" }),
        ).toBeVisible();
        await readableFrame(user.page);
        loading = await geometry(content, [name, logo]);
      } finally {
        await held.close();
      }
      await expect(
        user.page.getByRole("textbox", { name: "Organization name", exact: true }),
      ).toHaveValue(account.organizationName);
      await expect(
        user.page.getByRole("status", { name: "Loading organization name" }),
      ).toHaveCount(0);
      await readableFrame(user.page);
      await expectStable(testInfo, loading, await geometry(content, [name, logo]));
    });

    test("empty managed resources and conversations keep their section geometry", async ({
      account,
      client,
    }, testInfo) => {
      const user = await client(account);
      const held = await holdResponses(user.page, [
        "**/api/v1/organizations/resources?**",
        "**/api/v1/messaging/conversations/managed?**",
      ]);
      const panels = user.page.locator('[data-slot="settings-content"]');
      const resources = panels.filter({
        has: user.page.getByRole("heading", { name: "Resources", exact: true }),
      });
      const conversations = panels.filter({
        has: user.page.getByRole("heading", { name: "Conversations", exact: true }),
      });
      const content = resources.locator("..");
      let loading: Awaited<ReturnType<typeof geometry>>;
      try {
        await user.page.goto(
          `/settings/organization/conversations?workspaceId=${account.organizationId}`,
        );
        await held.ready;
        await expect(
          user.page.getByRole("status", { name: "Loading resources", exact: true }),
        ).toBeVisible();
        await expect(
          user.page.getByRole("status", { name: "Loading conversations", exact: true }),
        ).toBeVisible();
        await readableFrame(user.page);
        loading = await geometry(content, [resources, conversations]);
      } finally {
        await held.close();
      }
      await expect(
        user.page.getByRole("heading", { name: "No resources", exact: true }),
      ).toBeVisible();
      await expect(
        user.page.getByRole("heading", { name: "No channels or group messages", exact: true }),
      ).toBeVisible();
      await expect(
        user.page.getByRole("status", { name: /^Loading (resources|conversations)$/ }),
      ).toHaveCount(0);
      await readableFrame(user.page);
      await expectStable(testInfo, loading, await geometry(content, [resources, conversations]));
    });

    test("empty sharing requests and conversations keep their card geometry", async ({
      account,
      client,
    }, testInfo) => {
      const user = await client(account);
      const held = await holdResponses(user.page, [
        "**/api/v1/messaging/sharing/inbox?**",
        "**/api/v1/messaging/sharing/conversations?**",
      ]);
      const content = user.page.locator('[data-slot="settings-content"]');
      const requests = user.page.getByRole("region", { name: "Requests", exact: true });
      const conversations = user.page.getByRole("region", {
        name: "Shared conversations",
        exact: true,
      });
      let loading: Awaited<ReturnType<typeof geometry>>;
      try {
        await user.page.goto(
          `/settings/organization/sharing?workspaceId=${account.organizationId}`,
        );
        await held.ready;
        await expect(
          user.page.getByRole("status", { name: "Loading requests", exact: true }),
        ).toBeVisible();
        await expect(
          user.page.getByRole("status", { name: "Loading shared conversations", exact: true }),
        ).toBeVisible();
        await readableFrame(user.page);
        loading = await geometry(content, [requests, conversations]);
      } finally {
        await held.close();
      }
      await expect(
        user.page.getByRole("heading", { name: "No pending requests", exact: true }),
      ).toBeVisible();
      await expect(
        user.page.getByRole("heading", { name: "No conversations to manage", exact: true }),
      ).toBeVisible();
      await expect(
        user.page.getByRole("status", { name: /^Loading (requests|shared conversations)$/ }),
      ).toHaveCount(0);
      await readableFrame(user.page);
      await expectStable(testInfo, loading, await geometry(content, [requests, conversations]));
    });
  });
}
