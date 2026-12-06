import { conversation, test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";
import { fileURLToPath } from "node:url";

test("video attachments can seek forward and keep playing from the selected timestamp", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender);
  const sender = await client(actors.sender);
  const { page } = sender;
  await visit(sender, channel.id);
  const zone = page.getByRole("region", { name: "Message attachments", exact: true });
  await zone
    .getByLabel("Choose attachment files")
    .setInputFiles(fileURLToPath(new URL("./fixtures/forward-seek.webm", import.meta.url)));
  await expect(zone.getByText("Ready to attach", { exact: true })).toBeVisible();
  await zone.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByRole("link", { name: "Open forward-seek.webm", exact: true }).click();
  const video = page.getByRole("dialog").locator("video");
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.readyState))
    .toBeGreaterThanOrEqual(2);
  await video.evaluate((element: HTMLVideoElement) => element.play());
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime))
    .toBeGreaterThan(0);
  await video.evaluate((element: HTMLVideoElement) => {
    element.currentTime = 12;
  });
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.seeking))
    .toBe(false);
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime))
    .toBeGreaterThanOrEqual(12);
  const position = await video.evaluate((element: HTMLVideoElement) => element.currentTime);
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime))
    .toBeGreaterThan(position + 0.5);
  expect(await video.evaluate((element: HTMLVideoElement) => element.paused)).toBe(false);
});
