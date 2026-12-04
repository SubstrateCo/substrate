import {
  presenceClientMessage,
  type PresenceClientMessage,
  type PresenceMode,
} from "@substrate/contracts/presence";

import { result } from "../../../../server/integration/test-support/api";
import { uploadPicture } from "../../../../server/integration/test-support/files";
import { post, test, visit } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
import { expect, type Locator } from "@playwright/test";
import { z } from "zod";

async function expectUnclippedPresence(indicator: Locator) {
  const geometry = await indicator.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const clippedBy: string[] = [];
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      // Mobile pane wrappers use display: contents: they have no box and cannot clip.
      if (style.display === "contents") continue;
      const box = parent.getBoundingClientRect();
      const clipsX = /hidden|clip|auto|scroll/.test(style.overflowX);
      const clipsY = /hidden|clip|auto|scroll/.test(style.overflowY);
      if (
        (clipsX && (bounds.left < box.left - 0.5 || bounds.right > box.right + 0.5)) ||
        (clipsY && (bounds.top < box.top - 0.5 || bounds.bottom > box.bottom + 0.5))
      )
        clippedBy.push(parent.getAttribute("data-slot") ?? parent.tagName);
    }
    return { width: bounds.width, height: bounds.height, clippedBy };
  });
  expect(geometry.width).toBeGreaterThanOrEqual(10);
  expect(geometry.height).toBeGreaterThanOrEqual(10);
  expect(
    geometry.clippedBy,
    "The whole presence circle fits inside every clipping ancestor",
  ).toEqual([]);
}

for (const viewport of [
  { name: "desktop", width: 1280, height: 900 },
  { name: "mobile-web", width: 390, height: 844 },
]) {
  test(`DM avatars show live presence in the sidebar and header on ${viewport.name}`, async ({
    actors,
    client,
  }) => {
    test.setTimeout(30_000);
    const session = z
      .object({ user: z.object({ image: z.string().nullish() }) })
      .parse(await (await actors.member.request.get("/api/auth/get-session")).json());
    const setMode = async (mode: PresenceMode) => {
      const response = await actors.member.request.patch("/api/v1/presence/preferences", {
        data: {
          organizationId: actors.member.organizationId,
          mode,
          expiresAt: null,
          sharing: true,
        },
      });
      expect(response.ok(), "The DM participant saves their availability").toBe(true);
    };
    await setMode("automatic");
    try {
      const dm = await post<{ id: string }>(actors.sender, "messaging/conversations", {
        kind: "dm",
        emails: [actors.member.email],
      });
      const root = await post<{ id: string }>(actors.member, "messaging/messages", {
        conversationId: dm.id,
        body: "A direct message with live author presence.",
      });
      const viewer = await client(actors.sender);
      const participant = await client(actors.member);
      const watches: Extract<PresenceClientMessage, { type: "presence.watch" }>[] = [];
      let presenceReads = 0;
      viewer.page.on("websocket", (socket) => {
        if (new URL(socket.url()).pathname !== "/api/v1/realtime") return;
        socket.on("framesent", ({ payload }) => {
          const frame = presenceClientMessage.parse(JSON.parse(payload.toString()));
          if (frame.type === "presence.watch") watches.push(frame);
        });
      });
      viewer.page.on("request", (request) => {
        if (
          request.method() === "GET" &&
          new URL(request.url()).pathname.startsWith("/api/v1/presence/")
        )
          presenceReads++;
      });
      await viewer.page.setViewportSize(viewport);
      await visit(participant, dm.id);
      await visit(viewer, dm.id);
      const header = viewer.page.getByRole("heading").filter({ hasText: actors.member.name });
      await expect(header.getByRole("img", { name: "Active", exact: true })).toBeVisible();
      if (viewport.name === "mobile-web") {
        for (const theme of ["light", "dark"] as const) {
          await viewer.page.emulateMedia({ colorScheme: theme });
          await captureScreenshot(viewer.page, `mobile-presence-header-active-${theme}`, {
            fullPage: false,
          });
          await expectUnclippedPresence(header.getByRole("img", { name: "Active", exact: true }));
        }
      }
      const messages = viewer.page.getByRole("log", { name: "Messages", exact: true });
      await expect(messages.getByRole("img", { name: "Active", exact: true })).toBeVisible();
      await captureScreenshot(viewer.page, `presence-dm-${viewport.name}`);

      const sidebar = viewer.page.getByRole("complementary", {
        name: "Conversations",
        exact: true,
      });
      const row = sidebar
        .getByRole("region", { name: "Direct messages", exact: true })
        .getByRole("link")
        .filter({ hasText: actors.member.name });
      if (viewport.name === "mobile-web")
        await viewer.page
          .getByRole("button", { name: "Back to conversations", exact: true })
          .click();
      await expect(row.getByRole("img", { name: "Active", exact: true })).toBeVisible();
      if (viewport.name === "mobile-web") await row.click();

      const watchesBefore = watches.length;
      const readsBefore = presenceReads;
      for (let index = 0; index < 12; index++)
        await post(actors.member, "messaging/messages", {
          conversationId: dm.id,
          body: `More from the same DM participant ${index}`,
        });
      await expect(messages.getByText("More from the same DM participant 11")).toBeVisible();
      expect(watches).toHaveLength(watchesBefore);
      expect(presenceReads).toBe(readsBefore);
      for (const watch of watches) expect(watch.actorIds.length).toBeLessThanOrEqual(2);

      const { url: image } = await result<{ url: string }>(
        await uploadPicture(actors.member, "avatar"),
      );
      const updated = await actors.member.request.post("/api/auth/update-user", {
        data: { image },
      });
      expect(updated.ok()).toBe(true);
      await expect(header.locator("[data-slot=avatar-image]")).toHaveAttribute("src", image);
      await expect(messages.locator("[data-slot=avatar-image]")).toHaveAttribute("src", image);
      await expect(header.getByRole("img", { name: "Active", exact: true })).toBeVisible();
      await captureScreenshot(viewer.page, `presence-dm-photo-${viewport.name}`);

      await setMode("away");
      await expect(header.getByRole("img", { name: "Away", exact: true })).toBeVisible();
      if (viewport.name === "mobile-web") {
        await expectUnclippedPresence(header.getByRole("img", { name: "Away", exact: true }));
        for (const theme of ["light", "dark"] as const) {
          await viewer.page.emulateMedia({ colorScheme: theme });
          await captureScreenshot(viewer.page, `mobile-presence-header-away-${theme}`, {
            fullPage: false,
          });
        }
      }
      await expect(header.getByRole("img", { name: "Away", exact: true }).locator("svg")).toHaveCSS(
        "width",
        viewport.name === "mobile-web" ? "6px" : "8px",
      );
      await expect(messages.getByRole("img", { name: "Away", exact: true })).toBeVisible();
      if (viewport.name === "desktop")
        await expect(row.getByRole("img", { name: "Away", exact: true })).toBeVisible();
      await setMode("offline");
      await expect(header.getByRole("img", { name: "Offline", exact: true })).toBeVisible();
      if (viewport.name === "mobile-web") {
        await expectUnclippedPresence(header.getByRole("img", { name: "Offline", exact: true }));
        for (const theme of ["light", "dark"] as const) {
          await viewer.page.emulateMedia({ colorScheme: theme });
          await captureScreenshot(viewer.page, `mobile-presence-header-offline-${theme}`, {
            fullPage: false,
          });
        }
      }
      await expect(messages.getByRole("img", { name: "Offline", exact: true })).toBeVisible();
      if (viewport.name === "desktop")
        await expect(row.getByRole("img", { name: "Offline", exact: true })).toBeVisible();

      await post(actors.member, "messaging/messages", {
        conversationId: dm.id,
        threadId: root.id,
        body: "A thread reply with the same live presence.",
      });
      const watchesBeforeThread = watches.length;
      await messages
        .getByRole("article")
        .filter({ hasText: "A direct message with live author presence." })
        .getByRole("button", { name: /^1 reply/ })
        .click();
      const thread = viewer.page.getByRole("complementary", { name: "Thread", exact: true });
      await expect(thread.getByText("A thread reply with the same live presence.")).toBeVisible();
      await expect(thread.getByRole("img", { name: "Offline", exact: true })).toHaveCount(2);
      expect(watches).toHaveLength(watchesBeforeThread);
    } finally {
      await setMode("automatic");
      const restored = await actors.member.request.post("/api/auth/update-user", {
        data: { image: session.user.image ?? null },
      });
      expect(restored.ok()).toBe(true);
    }
  });
}
