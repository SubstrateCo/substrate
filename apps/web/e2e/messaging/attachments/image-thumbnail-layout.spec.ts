import type { CompletedUpload, UploadTicket } from "@substrate/contracts/files/input";
import type { ServiceResult } from "@substrate/contracts/result";

import { conversation, post, test, visit, type Actor } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
import { expect, type APIResponse } from "@playwright/test";

async function responseData<T>(response: APIResponse) {
  expect(response.ok(), "The real backend accepts the image fixture").toBe(true);
  const result: ServiceResult<T> = await response.json();
  if (!result.success) throw new Error(result.error.message);
  return result.data;
}

async function uploadImage(actor: Actor, file: { name: string; data: string }) {
  const data = Buffer.from(file.data, "base64");
  const ticket = await responseData<UploadTicket>(
    await actor.request.post("/api/v1/files/uploads", {
      data: {
        purpose: "file",
        filename: file.name,
        contentType: "image/png",
        size: data.length,
      },
    }),
  );
  const upload = await actor.request.put(ticket.uploadUrl, { headers: ticket.headers, data });
  expect(upload.ok()).toBe(true);
  return (
    await responseData<CompletedUpload>(
      await actor.request.post(`/api/v1/files/uploads/${ticket.uploadId}/complete`),
    )
  ).fileId;
}

for (const width of [1440, 390]) {
  test(`image mosaics stay compact and preserve the full image at ${width}px`, async ({
    actors,
    client,
  }) => {
    test.setTimeout(90_000);
    const channel = await conversation(actors.sender);
    const sender = await client(actors.sender);
    const { page } = sender;
    await page.setViewportSize({ width, height: 1100 });
    await visit(sender, channel.id);
    const samples = [
      { name: "landscape", width: 1200, height: 300 },
      { name: "portrait", width: 300, height: 1200 },
      { name: "square", width: 600, height: 600 },
      { name: "small", width: 80, height: 40 },
    ];
    const files = await page.evaluate(
      (samples) =>
        samples.map((sample) => {
          const canvas = document.createElement("canvas");
          canvas.width = sample.width;
          canvas.height = sample.height;
          const context = canvas.getContext("2d")!;
          context.fillStyle = "#dce8f6";
          context.fillRect(0, 0, sample.width, sample.height);
          context.fillStyle = "#172b3a";
          context.font = `${Math.min(sample.width, sample.height) / 8}px sans-serif`;
          context.fillText(sample.name, 8, Math.min(sample.width, sample.height) / 4);
          return { name: `${sample.name}.png`, data: canvas.toDataURL("image/png").split(",")[1]! };
        }),
      samples,
    );
    files.push({ name: "broken-image.png", data: Buffer.from("Not an image").toString("base64") });
    const attachmentFileIds = [];
    for (const file of files) attachmentFileIds.push(await uploadImage(actors.sender, file));
    await post(actors.sender, "messaging/messages", {
      conversationId: channel.id,
      body: "Image previews should fit the image, not a gray square.",
      attachmentFileIds,
    });
    const list = page.getByRole("list", { name: "Image attachments", exact: true });
    const fallback = list.getByRole("link", { name: "Download broken-image.png", exact: true });
    await expect(fallback).toBeVisible();
    expect((await fallback.locator("..").boundingBox())!.height).toBeLessThan(64);
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expect(page.locator("html")).toHaveClass(scheme === "dark" ? /dark/ : /light/);
      for (const sample of samples) {
        const preview = list.getByRole("button", {
          name: `Preview ${sample.name}.png`,
          exact: true,
        });
        await preview.scrollIntoViewIfNeeded();
        const image = preview.getByRole("img");
        await expect
          .poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth))
          .toBeGreaterThan(0);
        const bounds = (await image.boundingBox())!;
        const button = (await preview.boundingBox())!;
        const tile = (await preview.locator("..").boundingBox())!;
        const cell = (await preview.locator("../..").boundingBox())!;
        const scale = Math.min(1, cell.width / sample.width, 256 / sample.height);
        expect(bounds.width).toBeCloseTo(sample.width * scale, 0);
        expect(bounds.height).toBeCloseTo(sample.height * scale, 0);
        expect(bounds.height).toBeLessThanOrEqual(128);
        expect(button.width).toBeCloseTo(bounds.width, 0);
        expect(button.height).toBeCloseTo(bounds.height, 0);
        expect(tile.width).toBeCloseTo(bounds.width, 0);
        expect(tile.height).toBeCloseTo(bounds.height, 0);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
      }
      expect((await list.boundingBox())!.height).toBeLessThan(340);
      await list.scrollIntoViewIfNeeded();
      await captureScreenshot(page, `image-previews-${width}-${scheme}`, { fullPage: false });
    }
    const preview = list.getByRole("button", { name: "Preview landscape.png", exact: true });
    await preview.click();
    const viewer = page.getByRole("dialog");
    await expect(viewer.getByRole("heading", { name: "landscape.png", exact: true })).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await expect(viewer.getByRole("heading", { name: "portrait.png", exact: true })).toBeVisible();
    await page.keyboard.press("ArrowLeft");
    await expect(viewer.getByRole("heading", { name: "landscape.png", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(preview).toBeFocused();

    const singleFileId = await uploadImage(actors.sender, files[0]!);
    await post(actors.sender, "messaging/messages", {
      conversationId: channel.id,
      body: "A single image still wraps to its natural aspect ratio.",
      attachmentFileIds: [singleFileId],
    });
    const single = page.getByRole("article").filter({ hasText: "A single image still wraps" });
    const image = single.getByRole("img", { name: "landscape.png", exact: true });
    await image.scrollIntoViewIfNeeded();
    await expect
      .poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth))
      .toBeGreaterThan(0);
    const bounds = (await image.boundingBox())!;
    const button = (await single
      .getByRole("button", { name: "Preview landscape.png", exact: true })
      .boundingBox())!;
    expect(bounds.width / bounds.height).toBeCloseTo(4, 1);
    expect(button.height).toBeCloseTo(bounds.height, 0);
    expect(bounds.width).toBeGreaterThan(128);
    expect(bounds.height).toBeLessThanOrEqual(256);
  });
}
