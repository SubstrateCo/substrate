import { conversation, test, visit } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
import { expect } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test("phone videos open in a closable player without leaving the conversation", async ({
  account,
  client,
}) => {
  const channel = await conversation(account);
  const user = await client(account);
  const { page } = user;
  await visit(user, channel.id);
  const videoBytes = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 180;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#254963";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "white";
    context.font = "24px sans-serif";
    context.fillText("Launch review", 24, 96);
    const stream = canvas.captureStream(10);
    const recorder = new MediaRecorder(stream, { mimeType: "video/webm" });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => chunks.push(event.data);
    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });
    recorder.start();
    await new Promise((resolve) => setTimeout(resolve, 300));
    recorder.stop();
    await stopped;
    stream.getTracks().forEach((track) => track.stop());
    return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
  });
  const zone = page.getByRole("region", { name: "Message attachments", exact: true });
  await zone.getByLabel("Choose attachment files").setInputFiles({
    name: "Launch review.webm",
    mimeType: "video/webm",
    buffer: Buffer.from(videoBytes),
  });
  await expect(zone.getByText("Ready to attach", { exact: true })).toBeVisible();
  await zone.getByRole("button", { name: "Send", exact: true }).click();
  const launcher = page.getByRole("link", { name: "Open Launch review.webm", exact: true });
  await expect(launcher).toBeVisible();
  const originalUrl = page.url();
  const composer = zone.getByRole("textbox");
  await composer.fill("Keep my draft while watching");
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await launcher.click();
    const player = page.getByRole("dialog", { name: "Launch review.webm", exact: true });
    await expect(player).toBeVisible();
    await expect(player.locator("video")).toHaveAttribute("playsinline", "");
    await expect
      .poll(() => player.locator("video").evaluate((video: HTMLVideoElement) => video.readyState))
      .toBeGreaterThan(0);
    const close = player.getByRole("button", { name: "Close", exact: true });
    await expect(close).toBeInViewport();
    await captureScreenshot(page, `mobile-video-player-${theme}`, { fullPage: false });
    await close.click();
    await expect(player).toHaveCount(0);
    await expect(page).toHaveURL(originalUrl);
    await expect(composer).toHaveText("Keep my draft while watching");
    await expect(launcher).toBeFocused();
  }
});
