import { conversation } from "../test-support/fixtures";
import { test } from "../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

test("initial empty and populated sidebars wait for real group boundaries at 390px and 1440px", async ({
  account,
  client,
}, testInfo) => {
  let channels: { name: string }[] = [];
  for (const populated of [false, true]) {
    if (populated)
      channels = await Promise.all(Array.from({ length: 3 }, () => conversation(account)));
    for (const width of [390, 1440]) {
      await test.step(`initial ${populated ? "populated" : "empty"} sidebar at ${width}px`, async () => {
        // A new page starts with cleared storage and no loaded data, as a first visit does.
        const { page } = await client(account);
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        const held = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        const delivered = Promise.withResolvers<void>();
        await page.route("**/api/v1/messaging/conversations?**", async (route) => {
          const response = await route.fetch();
          held.resolve();
          await release.promise;
          try {
            await route.fulfill({ response });
          } finally {
            delivered.resolve();
          }
        });
        try {
          await page.goto(`/messages?workspaceId=${account.organizationId}`);
          await held.promise;
          const sidebar = page.getByRole("complementary", { name: "Conversations", exact: true });
          await expect(
            sidebar,
            "Do not paint guessed directory group heights before initial data is available",
          ).toHaveCount(0);
          release.resolve();
          await delivered.promise;
          await expect(sidebar).toBeVisible();
          const channelGroup = sidebar.getByRole("region", { name: "Channels", exact: true });
          const directGroup = sidebar.getByRole("region", {
            name: "Direct messages",
            exact: true,
          });
          await expect(
            directGroup.getByText("No conversations yet", { exact: true }),
          ).toBeVisible();
          if (populated) {
            for (const channel of channels)
              await expect(
                channelGroup
                  .getByRole("link")
                  .filter({ has: page.getByText(channel.name, { exact: true }) }),
              ).toBeVisible();
            await expect(channelGroup.getByRole("link")).toHaveCount(channels.length);
          } else {
            await expect(channelGroup.getByText("No channels yet", { exact: true })).toBeVisible();
          }
          await expect(
            sidebar.getByRole("status", { name: /Loading channels|Loading direct messages/ }),
            "The first directory render uses actual groups rather than placeholder row counts",
          ).toHaveCount(0);
          await testInfo.attach(
            `initial-sidebar-groups-${populated ? "populated" : "empty"}-${width}`,
            {
              contentType: "application/json",
              body: JSON.stringify({
                viewport: page.viewportSize(),
                populated,
                channels: await channelGroup.boundingBox(),
                directMessages: await directGroup.boundingBox(),
              }),
            },
          );
        } finally {
          release.resolve();
          await page.unrouteAll({ behavior: "wait" });
        }
      });
    }
  }
});
