import { test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("uploaded video keeps playing after forward and backward seeks", async ({
  account,
  client,
}) => {
  const sender = await client(account);
  const { page } = sender;
  const name = "forward-seek.webm";
  await visit(sender, undefined, "/files");
  await page.getByLabel("Choose files to upload", { exact: true }).setInputFiles({
    name,
    mimeType: "video/webm",
    buffer: await readFile(new URL("./fixtures/forward-seek.webm", import.meta.url)),
  });
  await page.getByRole("link", { name, exact: true }).click();
  const player = page.getByLabel(name, { exact: true }).and(page.locator("video"));
  await player.evaluate((element: HTMLVideoElement) => element.play());
  const position = () => player.evaluate((element: HTMLVideoElement) => element.currentTime);
  await expect.poll(position).toBeGreaterThan(0);
  for (const timestamp of [12, 2]) {
    await player.evaluate((element: HTMLVideoElement, time) => {
      element.currentTime = time;
    }, timestamp);
    await expect
      .poll(() => player.evaluate((element: HTMLVideoElement) => element.seeking))
      .toBe(false);
    await expect.poll(position).toBeGreaterThanOrEqual(timestamp);
    const start = await position();
    expect(start).toBeLessThan(timestamp + 4);
    await expect.poll(position).toBeGreaterThan(start + 0.5);
  }
});
