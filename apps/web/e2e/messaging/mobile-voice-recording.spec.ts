import { conversation, test, visit } from "../test-support/fixtures";
import { standalonePwa, syntheticMicrophone } from "../test-support/voice-recording";
import { expect } from "@playwright/test";

test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
  reducedMotion: "no-preference",
});

test("hiding the PWA releases the screen lock and keeps captured audio unsent", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender);
  const sender = await client(actors.sender);
  const { page } = sender;
  await syntheticMicrophone(page);
  await standalonePwa(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "wakeLock", {
      value: {
        async request(type: string) {
          document.documentElement.dataset.lock = type;
          return {
            async release() {
              delete document.documentElement.dataset.lock;
            },
          };
        },
      },
    });
  });
  await visit(sender, channel.id);
  const zone = page.getByRole("region", { name: "Message attachments", exact: true });
  await zone.getByRole("button", { name: "Record voice note" }).click();
  await page.waitForFunction(() => window.voiceChunkReady);
  await expect(page.locator("html")).toHaveAttribute("data-lock", "screen");
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
    Reflect.deleteProperty(document, "hidden");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(page.locator("html")).not.toHaveAttribute("data-lock");
  await expect(
    page.getByText("Recording stopped early. Check the audio before sending."),
  ).toBeVisible();
  await expect(zone.getByText("Ready to attach", { exact: true })).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(0);
});

test("PWA Send waits for its audio upload and publishes the caption and audio exactly once", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender, [actors.member.email]);
  const sender = await client(actors.sender);
  const reader = await client(actors.member);
  const { page } = sender;
  await syntheticMicrophone(page);
  await standalonePwa(page);
  await visit(sender, channel.id);
  await visit(reader, channel.id);
  const zone = page.getByRole("region", { name: "Message attachments", exact: true });
  await zone.getByRole("textbox").fill("Here is the voice update.");
  let sends = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/api/v1/messaging/messages"
    )
      sends++;
  });
  const uploaded = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route("**/api/v1/files/uploads/*/complete", async (route) => {
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    uploaded.resolve();
    await release.promise;
    await route.fulfill({ response });
  });
  try {
    await zone.getByRole("button", { name: "Record voice note" }).click();
    await page.waitForFunction(() => window.voiceChunkReady);
    await zone.getByRole("button", { name: "Send voice note", exact: true }).click();
    await uploaded.promise;
    expect(sends).toBe(0);
    await expect(reader.page.getByRole("article")).toHaveCount(0);
    release.resolve();
    await expect(
      reader.page.getByRole("article").filter({ hasText: "Here is the voice update." }),
    ).toHaveCount(1);
    await expect(reader.page.getByRole("region", { name: /^Audio attachment/ })).toBeVisible();
    expect(sends).toBe(1);
    await expect(zone.getByRole("list", { name: "Selected attachments" })).toHaveCount(0);
  } finally {
    release.resolve();
  }
});

test("a failed PWA recording Send retains the note for retry without sending it automatically later", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender);
  const sender = await client(actors.sender);
  const { page } = sender;
  await syntheticMicrophone(page);
  await standalonePwa(page);
  await visit(sender, channel.id);
  const zone = page.getByRole("region", { name: "Message attachments", exact: true });
  await page.route("**/api/v1/files/uploads/*/complete", (route) => route.abort());
  await zone.getByRole("button", { name: "Record voice note" }).click();
  await page.waitForFunction(() => window.voiceChunkReady);
  await zone.getByRole("button", { name: "Send voice note", exact: true }).click();
  await expect(zone.getByText("Upload failed. Try again.", { exact: true })).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(0);
  await page.unroute("**/api/v1/files/uploads/*/complete");
  await zone.getByRole("button", { name: /^Retry Voice note / }).click();
  await expect(zone.getByText("Ready to attach", { exact: true })).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(0);
  await zone.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByRole("region", { name: /^Audio attachment/ })).toBeVisible();
});
