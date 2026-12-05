import type { CompletedUpload, UploadTicket } from "@substrate/contracts/files/input";
import type { ServiceResult } from "@substrate/contracts/result";

import {
  conversation,
  inviteMember,
  isolateContext,
  post,
  test,
  visit,
  type Actor,
  type Client,
} from "../../test-support/fixtures";
import {
  startLayoutShiftAudit,
  type AuditCoverage,
} from "../../test-support/measurement/layout-shifts";
import { project } from "../../test-support/tasks";
import { atEachViewport } from "../viewports";
import { expect, type APIResponse, type Locator, type Page, type TestInfo } from "@playwright/test";

const phase = process.env.LAYOUT_SHIFT_AUDIT_PHASE ?? "after";
type Box = Pick<DOMRect, "x" | "y" | "width" | "height">;

async function data<T>(response: APIResponse) {
  expect(response.ok(), "The real backend accepts the fixture").toBe(true);
  const result: ServiceResult<T> = await response.json();
  if (!result.success) throw new Error(result.error.message);
  return result.data;
}

async function imageBytes(page: Page) {
  const encoded = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 800;
    canvas.height = 1200;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#eef2f6";
    context.fillRect(0, 0, 800, 1200);
    context.fillStyle = "#172b3a";
    context.fillRect(80, 80, 640, 1040);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  return Buffer.from(encoded, "base64");
}

async function upload(actor: Actor, bytes: Buffer, filename: string) {
  const ticket = await data<UploadTicket>(
    await actor.request.post("/api/v1/files/uploads", {
      data: { purpose: "file", filename, contentType: "image/png", size: bytes.length },
    }),
  );
  const uploaded = await actor.request.put(ticket.uploadUrl, {
    headers: ticket.headers,
    data: bytes,
  });
  expect(uploaded.ok(), "The signed upload stores the actual PNG").toBe(true);
  return (
    await data<CompletedUpload>(
      await actor.request.post(`/api/v1/files/uploads/${ticket.uploadId}/complete`),
    )
  ).fileId;
}

async function box(locator: Locator): Promise<Box> {
  await expect(locator).toBeVisible();
  await locator
    .page()
    .evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
  const bounds = await locator.boundingBox();
  if (!bounds) throw new Error("The measured control has no visible footprint.");
  return bounds;
}

async function audit(testInfo: TestInfo, name: string, before: Box, after: Box) {
  await testInfo.attach(name, {
    body: JSON.stringify({ phase, test: testInfo.titlePath, before, after }, null, 2),
    contentType: "application/json",
  });
  if (phase === "before") return;
  for (const dimension of ["width", "height"] as const)
    expect(
      Math.abs(after[dimension] - before[dimension]),
      `${name}: ${dimension} drift in CSS pixels`,
    ).toBeLessThanOrEqual(1);
}

// A 700 ms window before an action or measurement, so late moves have time to show.
async function observationWindow(page: Page) {
  await page.waitForTimeout(700);
}

async function seedPreview(sender: Actor, bytes: Buffer, outcome: "loaded" | "failed") {
  const fileId = await upload(sender, bytes, `layout-preview-${outcome}.png`);
  const channel = await conversation(sender);
  await post(sender, "messaging/messages", {
    conversationId: channel.id,
    body: "A delayed portrait preview",
    attachmentFileIds: [fileId],
  });
  await post(sender, "messaging/messages", {
    conversationId: channel.id,
    body: "The message below the portrait must remain readable.",
  });
  return channel;
}

async function checkPreview(
  viewer: Client,
  sender: Actor,
  channel: { id: string },
  outcome: "loaded" | "failed",
  viewport: { width: number },
  testInfo: TestInfo,
) {
  const { page } = viewer;
  const filename = `layout-preview-${outcome}.png`;
  isolateContext(page);
  const networkAudit = await startLayoutShiftAudit(page);
  const coverage: AuditCoverage = {
    route: "/messages",
    readiness: false,
    interaction: `message thumbnail preview ${outcome}`,
    complete: false,
    error: null,
  };

  const requested = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const previewUrl = "**/api/v1/files/attachments/messages/preview?*";
  await page.route(previewUrl, async (route) => {
    requested.resolve();
    await release.promise;
    if (outcome === "failed") await route.abort("failed");
    else {
      const response = await route.fetch();
      expect(response.ok(), "The seeded attachment has a real preview").toBe(true);
      await route.fulfill({ response });
    }
  });
  try {
    const since = viewer.events.length;
    const search = new URLSearchParams({
      workspaceId: sender.organizationId,
      conversationId: channel.id,
    });
    await page.goto(`/messages?${search}`, { timeout: 30_000 });
    await expect
      .poll(() => viewer.events.slice(since).some((event) => event.type === "ready"), {
        timeout: 30_000,
        message: "The cold-load workspace completes its authenticated WebSocket handshake",
      })
      .toBe(true);
    await expect(
      page.getByRole("region", { name: "Message attachments", exact: true }),
    ).toBeVisible({ timeout: 30_000 });
    const message = page.getByRole("article").filter({ hasText: "A delayed portrait preview" });
    const body = message.getByText("A delayed portrait preview", { exact: true });
    const list = message.getByRole("list", { name: "Image attachments", exact: true });
    const cell = list.locator(":scope > li");
    const image = cell.getByRole("img", { name: filename, exact: true });
    const next = page
      .getByRole("article")
      .filter({ hasText: "The message below the portrait must remain readable." });
    await requested.promise;
    // The preview request is held, so the image has not decoded yet.
    await expect(image).toBeAttached();
    expect(await image.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBe(0);
    coverage.readiness = true;
    await networkAudit.mark("thumbnail-loading");
    release.resolve();

    if (outcome === "loaded") {
      await expect
        .poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth))
        .toBe(800);
      await networkAudit.mark("thumbnail-loaded");
      await image.scrollIntoViewIfNeeded();
      const preview = await box(image);
      const column = await box(cell);
      // The design shows the whole image at its own size, capped at 256px high and the cell width.
      const scale = Math.min(1, column.width / 800, 256 / 1200);
      expect(preview.width, "Preview width follows the image").toBeCloseTo(800 * scale, 0);
      expect(preview.height, "Preview height follows the image").toBeCloseTo(1200 * scale, 0);
      expect(preview.x, "Preview starts inside its cell").toBeGreaterThanOrEqual(column.x);
      expect(preview.x + preview.width, "Preview ends inside its cell").toBeLessThanOrEqual(
        column.x + column.width + 1,
      );
      const article = await box(message);
      expect(preview.x + preview.width, "Preview stays inside the message").toBeLessThanOrEqual(
        article.x + article.width,
      );
      expect(preview.x + preview.width, "Preview stays on screen").toBeLessThanOrEqual(
        viewport.width,
      );
    } else {
      const download = cell.getByRole("link", { name: `Download ${filename}`, exact: true });
      await expect(download).toBeVisible();
      await networkAudit.mark("thumbnail-failed");
      await expect(cell.getByText(filename, { exact: true })).toBeVisible();
      await expect(image, "No broken image stays in the message").toHaveCount(0);
      await expect(
        cell.getByRole("button", { name: `Preview ${filename}`, exact: true }),
      ).toHaveCount(0);
      await download.scrollIntoViewIfNeeded();
      const row = await box(
        cell.getByRole("list", { name: "Attachments", exact: true }).getByRole("listitem"),
      );
      // A compact row, not the up to 256px that an image preview takes.
      expect(row.height, "The download row is compact").toBeLessThan(64);
      const space = await box(list);
      // Only the row and its list's 8px top and bottom margins remain; no image box.
      expect(
        space.height - row.height,
        "The failed preview takes no image space",
      ).toBeLessThanOrEqual(16 + 1);
      const article = await box(message);
      expect(row.x + row.width, "Download row stays inside the message").toBeLessThanOrEqual(
        article.x + article.width,
      );
    }

    const text = await box(body);
    const media = await box(list);
    expect(text.y + text.height, "Message text sits above the preview").toBeLessThanOrEqual(
      media.y + 1,
    );
    await next.scrollIntoViewIfNeeded();
    const settledMedia = await box(list);
    const below = await box(next);
    expect(below.y, "The next message starts below the preview").toBeGreaterThanOrEqual(
      settledMedia.y + settledMedia.height - 1,
    );

    // Once the preview state settles, nothing moves later.
    const settledAt = await page.evaluate(() => performance.now());
    await networkAudit.settle();
    const later = await box(next);
    expect(Math.abs(later.y - below.y), "The next message keeps its position").toBeLessThanOrEqual(
      1,
    );
    expect(
      Math.abs(later.height - below.height),
      "The next message keeps its height",
    ).toBeLessThanOrEqual(1);
    const lateShifts = await page.evaluate(
      (since) =>
        window.layoutShiftAudit.shifts.filter(
          (shift) => !shift.hadRecentInput && shift.startTime > since,
        ),
      settledAt,
    );
    expect(lateShifts, "No layout shift after the preview settles").toEqual([]);
    await testInfo.attach(`thumbnail-${outcome}`, {
      body: JSON.stringify({ phase, test: testInfo.titlePath, media: settledMedia, below }),
      contentType: "application/json",
    });
    coverage.complete = true;
  } catch (error) {
    coverage.error = error instanceof Error ? error.message : String(error);
    throw error;
  } finally {
    release.resolve();
    await page.unroute(previewUrl);
    await networkAudit.attach(testInfo, coverage);
  }
}

const viewports = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
];

test.beforeEach(() => {
  expect(["before", "after"], "Use an explicit supported audit phase").toContain(phase);
});

// A message image preview has no reserved size while it loads: the attachment data carries
// no width or height, so the preview box is empty until the image decodes. A check that the
// loading box matches the final box is not possible until the data carries dimensions.
// These steps verify the final layout that the design promises and that it then stays put.
test("message previews fit when loaded, become a download row when failed, and leave the next message settled", async ({
  actors,
  client,
}, testInfo) => {
  test.setTimeout(60_000);
  const checks = viewports.flatMap((viewport) =>
    (
      [
        [
          "loaded",
          "loaded message preview fits its aspect ratio in the column and leaves the next message settled",
        ],
        [
          "failed",
          "failed message preview becomes a download row without image space and leaves the next message settled",
        ],
      ] as const
    ).map(([outcome, title]) => ({ viewport, outcome, title })),
  );
  // Each check has its own page, conversation, and throttled audit session, so they run side by
  // side. Every conversation exists before any page navigates, so none arrives live.
  const viewers = await Promise.all(checks.map(() => client(actors.sender)));
  const bytes = await imageBytes(viewers[0]!.page);
  const channels: { id: string }[] = [];
  for (const check of checks) channels.push(await seedPreview(actors.sender, bytes, check.outcome));
  const results = await Promise.allSettled(
    checks.map(({ viewport, outcome, title }, index) =>
      test.step(`media layout at ${viewport.width}px › ${title}`, async () => {
        const viewer = viewers[index]!;
        await viewer.page.setViewportSize(viewport);
        await checkPreview(viewer, actors.sender, channels[index]!, outcome, viewport, testInfo);
      }),
    ),
  );
  for (const result of results) if (result.status === "rejected") throw result.reason;
});

// Each viewport has its own page and project. Both projects exist before any page opens.
test("record attachment draft reserves its preview footprint before the blob URL exists", async ({
  actors,
  client,
}, testInfo) => {
  const projects = new Map<number, { entityId: string }>();
  for (const viewport of viewports) projects.set(viewport.width, await project(actors.sender));
  await atEachViewport("media layout", async (viewport) => {
    const viewer = await client(actors.sender);
    const { page } = viewer;
    await page.setViewportSize(viewport);
    const bytes = await imageBytes(page);
    const created = projects.get(viewport.width)!;
    await visit(viewer, undefined, "/tasks", { projectId: created.entityId });
    await page
      .getByRole("group", { name: "Project actions", exact: true })
      .getByRole("button", { name: "New task", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: "New task", exact: true });
    await dialog.getByLabel("Task title", { exact: true }).fill("Inspect draft image reservation");
    const zone = dialog.getByRole("region", { name: "New task attachments", exact: true });
    const filename = "layout-draft.png";

    // Observe the existing effect's call without delaying or replacing its real blob URL.
    // This captures the committed fallback before setSrc can replace it in the next render.
    const observation = await page.evaluateHandle((name) => {
      const original = URL.createObjectURL.bind(URL);
      const samples: { media: Box; row: Box }[] = [];
      URL.createObjectURL = (blob) => {
        if (blob instanceof File && blob.name === name) {
          const media = document.querySelector(
            'ul[aria-label="Selected attachments"] [data-slot="item-media"]',
          );
          const row = media?.closest("li");
          if (media && row)
            samples.push({
              media: media.getBoundingClientRect().toJSON(),
              row: row.getBoundingClientRect().toJSON(),
            });
        }
        return original(blob);
      };
      return { samples, restore: () => (URL.createObjectURL = original) };
    }, filename);
    try {
      await observationWindow(page);
      await zone.getByLabel("Choose attachment files").setInputFiles({
        name: filename,
        mimeType: "image/png",
        buffer: bytes,
      });
      // The draft preview is local and must reserve space even if the remote upload fails.
      // Decode readiness, not storage completion, defines the end of this measurement.
      const preview = zone.getByRole("img", { name: `Preview of ${filename}`, exact: true });
      await expect
        .poll(() => preview.evaluate((node: HTMLImageElement) => node.naturalWidth))
        .toBe(800);
      await observationWindow(page);
      await testInfo.attach("draft-upload-status", {
        body: JSON.stringify({
          phase,
          viewport,
          status: await zone.getByRole("status").textContent(),
        }),
        contentType: "application/json",
      });
      const samples = await observation.evaluate((state) => state.samples);
      expect(samples.length, "The draft effect's fallback footprint was captured").toBeGreaterThan(
        0,
      );
      const media = zone.locator('[data-slot="item-media"]');
      await audit(testInfo, "draft-preview-media", samples[0]!.media, await box(media));
      await audit(
        testInfo,
        "draft-preview-row",
        samples[0]!.row,
        await box(zone.getByRole("listitem")),
      );
    } finally {
      await observation.evaluate((state) => state.restore());
      await observation.dispose();
    }
  });
});

for (const viewport of viewports) {
  test.describe(`media layout at ${viewport.width}px`, () => {
    test.use({ viewport });

    test("profile Message button keeps its footprint while a real direct message is created", async ({
      account,
      actors,
      freshSession,
      client,
    }, testInfo) => {
      // A fresh workspace prevents an earlier test's DM from bypassing the pending request.
      const member = await freshSession(actors.member);
      const invitation = await inviteMember(account, member.email);
      const accepted = await member.request.post("/api/auth/organization/accept-invitation", {
        data: { invitationId: invitation.id },
      });
      expect(accepted.ok(), "The profile author joins the isolated workspace").toBe(true);
      const activated = await member.request.post("/api/auth/organization/set-active", {
        data: { organizationId: account.organizationId },
      });
      expect(activated.ok(), "The author's isolated session selects the test workspace").toBe(true);
      const channel = await conversation(account, [member.email]);
      const body = "Open my profile to start a direct conversation.";
      await post({ ...member, organizationId: account.organizationId }, "messaging/messages", {
        conversationId: channel.id,
        body,
      });
      const viewer = await client(account);
      const { page } = viewer;
      await visit(viewer, channel.id);
      const author = page
        .getByRole("article")
        .filter({ hasText: body })
        .getByRole("button", { name: member.name, exact: true });
      await author.focus();
      await page.keyboard.press("Enter");
      const profile = page.getByRole("dialog", { name: `${member.name} profile` });
      const message = profile.getByRole("button", { name: "Message", exact: true });
      await expect(message).toBeEnabled();
      const before = await box(message);
      await observationWindow(page);
      const requested = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const conversationsUrl = "**/api/v1/messaging/conversations";
      await page.route(conversationsUrl, async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        const response = await route.fetch();
        expect(response.ok(), "The real backend creates the DM").toBe(true);
        requested.resolve();
        await release.promise;
        await route.fulfill({ response });
      });
      try {
        await message.click();
        await requested.promise;
        await expect(message).toHaveAttribute("aria-busy", "true");
        await expect(message).toBeDisabled();
        await observationWindow(page);
        await audit(testInfo, "profile-message-pending", before, await box(message));
        release.resolve();
        await expect(profile).toBeHidden();
        await expect(
          page.getByRole("textbox", { name: `Message ${member.name}`, exact: true }),
        ).toBeVisible();
      } finally {
        release.resolve();
        await page.unroute(conversationsUrl);
      }
    });
  });
}
