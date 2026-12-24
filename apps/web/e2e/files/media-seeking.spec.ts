import { conversation, test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

/** Twenty seconds of mono PCM, kept in code rather than adding another binary fixture. */
function audioFixture() {
  const samples = 8_000 * 20;
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write("WAVEfmt ", 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(8_000, 24);
  buffer.writeUInt32LE(16_000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(samples * 2, 40);
  return buffer;
}

for (const source of ["messages", "files"]) {
  for (const kind of ["video", "audio"]) {
    test(`${source} ${kind} keeps playing after forward and backward seeks`, async ({
      account,
      client,
    }) => {
      const sender = await client(account);
      const { page } = sender;
      const upload =
        kind === "video"
          ? {
              name: "forward-seek.webm",
              mimeType: "video/webm",
              buffer: await readFile(new URL("./fixtures/forward-seek.webm", import.meta.url)),
            }
          : { name: "forward-seek.wav", mimeType: "audio/wav", buffer: audioFixture() };
      if (source === "messages") {
        const channel = await conversation(account);
        await visit(sender, channel.id);
        const zone = page.getByRole("region", { name: "Message attachments", exact: true });
        await zone.getByLabel("Choose attachment files").setInputFiles(upload);
        await expect(zone.getByText("Ready to attach", { exact: true })).toBeVisible();
        const sent = page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === "/api/v1/messaging/messages" &&
            response.request().method() === "POST",
        );
        await zone.getByRole("button", { name: "Send", exact: true }).click();
        expect((await sent).ok()).toBe(true);
        await expect(zone.getByText("Ready to attach", { exact: true })).toHaveCount(0);
        if (kind === "video")
          await page
            .getByRole("article")
            .getByRole("link", { name: `Play ${upload.name}`, exact: true })
            .click();
      } else {
        await visit(sender, undefined, "/files");
        await page.getByLabel("Choose files to upload", { exact: true }).setInputFiles(upload);
        await page.getByRole("link", { name: upload.name, exact: true }).click();
      }
      const player = page.getByLabel(upload.name, { exact: true }).and(page.locator(kind));
      await expect
        .poll(() => player.evaluate((element: HTMLMediaElement) => element.readyState))
        .toBeGreaterThanOrEqual(2);
      if (kind === "audio")
        await page.getByRole("button", { name: `Play ${upload.name}`, exact: true }).click();
      else await player.evaluate((element: HTMLMediaElement) => element.play());
      await expect
        .poll(() => player.evaluate((element: HTMLMediaElement) => element.currentTime))
        .toBeGreaterThan(0);
      for (const timestamp of [12, 2]) {
        await player.evaluate((element: HTMLMediaElement, time) => {
          element.currentTime = time;
        }, timestamp);
        await expect
          .poll(() => player.evaluate((element: HTMLMediaElement) => element.seeking))
          .toBe(false);
        await expect
          .poll(() => player.evaluate((element: HTMLMediaElement) => element.currentTime))
          .toBeGreaterThanOrEqual(timestamp);
        expect(
          await player.evaluate((element: HTMLMediaElement) => element.currentTime),
        ).toBeLessThan(timestamp + 4);
        const position = await player.evaluate((element: HTMLMediaElement) => element.currentTime);
        await expect
          .poll(() => player.evaluate((element: HTMLMediaElement) => element.currentTime))
          .toBeGreaterThan(position + 0.5);
        expect(await player.evaluate((element: HTMLMediaElement) => element.paused)).toBe(false);
      }
    });
  }
}
