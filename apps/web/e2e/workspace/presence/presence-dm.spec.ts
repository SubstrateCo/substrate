import { type PresenceClientMessage, type PresenceMode } from "@substrate/contracts/presence";
import { realtimeClientMessage } from "@substrate/contracts/realtime";

import { result } from "../../../../server/integration/test-support/api";
import { uploadPicture } from "../../../../server/integration/test-support/files";
import { inviteMember, post, test, visit } from "../../test-support/fixtures";
import { captureScreenshot, capturingScreenshots } from "../../test-support/screenshots";
import { parallelSteps } from "../viewports";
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

const viewports = [
  { name: "desktop", width: 1280, height: 900 },
  { name: "mobile-web", width: 390, height: 844 },
] as const;

// One participant changes presence; a desktop viewer and a phone viewer of the same DM check
// each change side by side.
test("DM avatars show live presence in the sidebar and header on desktop and mobile-web", async ({
  account,
  actors,
  client,
  freshSession,
}) => {
  test.setTimeout(30_000);
  // The viewer is a new account, so its sidebar holds only this DM: the shared worker actors
  // gain DMs with other people in other specs, and the sidebar watches those people too.
  const owner = account;
  const joined = await freshSession(actors.member);
  const invitation = await inviteMember(owner, joined.email);
  const accepted = await joined.request.post("/api/auth/organization/accept-invitation", {
    data: { invitationId: invitation.id },
  });
  expect(accepted.ok()).toBe(true);
  const activated = await joined.request.post("/api/auth/organization/set-active", {
    data: { organizationId: owner.organizationId },
  });
  expect(activated.ok()).toBe(true);
  const member = {
    ...joined,
    organizationId: owner.organizationId,
    state: await joined.request.storageState(),
  };
  const session = z
    .object({ user: z.object({ image: z.string().nullish() }) })
    .parse(await (await member.request.get("/api/auth/get-session")).json());
  const setMode = async (mode: PresenceMode) => {
    const response = await member.request.patch("/api/v1/presence/preferences", {
      data: {
        organizationId: member.organizationId,
        mode,
        expiresAt: null,
        sharing: true,
      },
    });
    expect(response.ok(), "The DM participant saves their availability").toBe(true);
  };
  await setMode("automatic");
  try {
    const dm = await post<{ id: string }>(owner, "messaging/conversations", {
      kind: "dm",
      emails: [member.email],
    });
    const root = await post<{ id: string }>(member, "messaging/messages", {
      conversationId: dm.id,
      body: "A direct message with live author presence.",
    });
    const participant = await client(member);
    await visit(participant, dm.id);
    const viewers = await Promise.all(
      viewports.map(async (viewport) => {
        const viewer = await client(owner);
        const watches: Extract<PresenceClientMessage, { type: "presence.watch" }>[] = [];
        const counts = { presenceReads: 0, watchesBefore: 0, readsBefore: 0 };
        viewer.page.on("websocket", (socket) => {
          if (new URL(socket.url()).pathname !== "/api/v1/realtime") return;
          socket.on("framesent", ({ payload }) => {
            const frame = realtimeClientMessage.parse(JSON.parse(payload.toString()));
            if (frame.type === "presence.watch") watches.push(frame);
          });
        });
        viewer.page.on("request", (request) => {
          if (
            request.method() === "GET" &&
            new URL(request.url()).pathname.startsWith("/api/v1/presence/")
          )
            counts.presenceReads++;
        });
        await viewer.page.setViewportSize(viewport);
        const page = viewer.page;
        const header = page.getByRole("heading").filter({ hasText: member.name });
        const messages = page.getByRole("log", { name: "Messages", exact: true });
        const row = page
          .getByRole("complementary", { name: "Conversations", exact: true })
          .getByRole("region", { name: "Direct messages", exact: true })
          .getByRole("link")
          .filter({ hasText: member.name });
        return { viewer, viewport, page, watches, counts, header, messages, row };
      }),
    );
    const eachViewer = (title: string, run: (viewer: (typeof viewers)[number]) => Promise<void>) =>
      parallelSteps(
        viewers.map((viewer) => [`${title} on ${viewer.viewport.name}`, () => run(viewer)]),
      );

    await eachViewer(
      "the participant shows as active",
      async ({ viewer, viewport, page, header, messages, row }) => {
        await visit(viewer, dm.id);
        await expect(header.getByRole("img", { name: "Active", exact: true })).toBeVisible();
        if (viewport.name === "mobile-web") {
          await expectUnclippedPresence(header.getByRole("img", { name: "Active", exact: true }));
          if (capturingScreenshots) {
            for (const theme of ["light", "dark"] as const) {
              await page.emulateMedia({ colorScheme: theme });
              await captureScreenshot(page, `mobile-presence-header-active-${theme}`, {
                fullPage: false,
              });
            }
          }
        }
        await expect(messages.getByRole("img", { name: "Active", exact: true })).toBeVisible();
        await captureScreenshot(page, `presence-dm-${viewport.name}`);
        if (viewport.name === "mobile-web")
          await page.getByRole("button", { name: "Back to conversations", exact: true }).click();
        await expect(row.getByRole("img", { name: "Active", exact: true })).toBeVisible();
        if (viewport.name === "mobile-web") await row.click();
      },
    );

    for (const viewer of viewers) {
      viewer.counts.watchesBefore = viewer.watches.length;
      viewer.counts.readsBefore = viewer.counts.presenceReads;
    }
    for (let index = 0; index < 12; index++)
      await post(member, "messaging/messages", {
        conversationId: dm.id,
        body: `More from the same DM participant ${index}`,
      });
    await eachViewer(
      "more messages from the same participant do not watch or read presence again",
      async ({ messages, watches, counts }) => {
        await expect(messages.getByText("More from the same DM participant 11")).toBeVisible();
        // All 12 messages render before the watch and read counts are checked.
        await expect(messages.getByText(/^More from the same DM participant \d+$/)).toHaveCount(12);
        expect(watches).toHaveLength(counts.watchesBefore);
        expect(counts.presenceReads).toBe(counts.readsBefore);
        for (const watch of watches) expect(watch.actorIds.length).toBeLessThanOrEqual(2);
      },
    );

    const { url: image } = await result<{ url: string }>(await uploadPicture(member, "avatar"));
    const updated = await member.request.post("/api/auth/update-user", {
      data: { image },
    });
    expect(updated.ok()).toBe(true);
    await eachViewer(
      "a new photo keeps the live presence",
      async ({ viewport, page, header, messages }) => {
        await expect(header.locator("[data-slot=avatar-image]")).toHaveAttribute("src", image);
        await expect(messages.locator("[data-slot=avatar-image]")).toHaveAttribute("src", image);
        await expect(header.getByRole("img", { name: "Active", exact: true })).toBeVisible();
        await captureScreenshot(page, `presence-dm-photo-${viewport.name}`);
      },
    );

    await setMode("away");
    await eachViewer(
      "the participant shows as away",
      async ({ viewport, page, header, messages, row }) => {
        await expect(header.getByRole("img", { name: "Away", exact: true })).toBeVisible();
        if (viewport.name === "mobile-web") {
          await expectUnclippedPresence(header.getByRole("img", { name: "Away", exact: true }));
          if (capturingScreenshots) {
            for (const theme of ["light", "dark"] as const) {
              await page.emulateMedia({ colorScheme: theme });
              await captureScreenshot(page, `mobile-presence-header-away-${theme}`, {
                fullPage: false,
              });
            }
          }
        }
        await expect(
          header.getByRole("img", { name: "Away", exact: true }).locator("svg"),
        ).toHaveCSS("width", viewport.name === "mobile-web" ? "6px" : "8px");
        await expect(messages.getByRole("img", { name: "Away", exact: true })).toBeVisible();
        if (viewport.name === "desktop")
          await expect(row.getByRole("img", { name: "Away", exact: true })).toBeVisible();
      },
    );

    await setMode("offline");
    await eachViewer(
      "the participant shows as offline",
      async ({ viewport, page, header, messages, row }) => {
        await expect(header.getByRole("img", { name: "Offline", exact: true })).toBeVisible();
        if (viewport.name === "mobile-web") {
          await expectUnclippedPresence(header.getByRole("img", { name: "Offline", exact: true }));
          if (capturingScreenshots) {
            for (const theme of ["light", "dark"] as const) {
              await page.emulateMedia({ colorScheme: theme });
              await captureScreenshot(page, `mobile-presence-header-offline-${theme}`, {
                fullPage: false,
              });
            }
          }
        }
        await expect(messages.getByRole("img", { name: "Offline", exact: true })).toBeVisible();
        if (viewport.name === "desktop")
          await expect(row.getByRole("img", { name: "Offline", exact: true })).toBeVisible();
      },
    );

    await post(member, "messaging/messages", {
      conversationId: dm.id,
      threadId: root.id,
      body: "A thread reply with the same live presence.",
    });
    await eachViewer(
      "a thread reply shows the same live presence without a new watch",
      async ({ page, messages, watches }) => {
        const watchesBeforeThread = watches.length;
        await messages
          .getByRole("article")
          .filter({ hasText: "A direct message with live author presence." })
          .getByRole("button", { name: /^1 reply/ })
          .click();
        const thread = page.getByRole("complementary", { name: "Thread", exact: true });
        await expect(thread.getByText("A thread reply with the same live presence.")).toBeVisible();
        await expect(thread.getByRole("img", { name: "Offline", exact: true })).toHaveCount(2);
        expect(watches).toHaveLength(watchesBeforeThread);
      },
    );
  } finally {
    await setMode("automatic");
    const restored = await member.request.post("/api/auth/update-user", {
      data: { image: session.user.image ?? null },
    });
    expect(restored.ok()).toBe(true);
  }
});
