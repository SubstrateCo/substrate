import { isolateContext, post, test, visit } from "../test-support/fixtures";
import { installMediaProbe, readMediaProbe } from "./media-probe";
import {
  captureMeetingScreen,
  enablePreview,
  meetingChannel,
  reviewThemes,
  realMediaBrowserArgs,
  setMeetingTheme,
} from "./test-support";
import { expect } from "@playwright/test";

test.use({
  channel: "chromium",
  launchOptions: {
    args: realMediaBrowserArgs,
  },
});

// Later specs in this worker find the shared actors by their fixture names.
test.afterEach(async ({ actors }) => {
  for (const actor of [actors.sender, actors.member])
    await actor.request.post("/api/auth/update-user", { data: { name: actor.name } });
});

for (const theme of reviewThemes("light")) {
  test(`call survives app navigation and a pop-out, and Leave acts immediately (${theme})`, async ({
    actors,
    client,
  }) => {
    test.setTimeout(90_000);
    const account = actors.sender;
    await account.request.post("/api/auth/update-user", { data: { name: "Maya Patel" } });
    await actors.member.request.post("/api/auth/update-user", { data: { name: "Alex Morgan" } });
    const project = await post<{ id: string }>(account, "tasks/mutations", {
      organizationId: account.organizationId,
      action: "createProject",
      name: "Product launch",
    });
    for (const title of [
      "Review onboarding flow",
      "Update launch checklist",
      "Share design feedback",
    ]) {
      await post(account, "tasks/mutations", {
        organizationId: account.organizationId,
        action: "createTask",
        projectEntityId: project.id,
        title,
      });
    }
    const channel = await meetingChannel(account, [actors.member], "Design sync");
    const host = await client(account);
    const page = host.page;
    let joins = 0;
    page.on("request", (request) => {
      if (
        new URL(request.url()).pathname === "/api/v1/meetings/join" &&
        request.method() === "POST"
      )
        joins++;
    });
    isolateContext(page);
    await page.context().grantPermissions(["camera", "microphone"]);
    await installMediaProbe(page);
    await setMeetingTheme(page, theme);
    await visit(host, channel.id);
    await page.getByRole("button", { name: "Start call", exact: true }).click();
    await page.getByRole("button", { name: "Device settings", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "Device settings", exact: true });
    await settings.getByRole("slider", { name: "Ring volume", exact: true }).focus();
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowRight");
    await expect(settings.getByText("Ring volume · 5%", { exact: true })).toBeVisible();
    await settings.getByRole("button", { name: "Test ring", exact: true }).click();
    await settings.getByRole("button", { name: "Done", exact: true }).click();
    await page.getByRole("button", { name: "Device settings", exact: true }).click();
    await expect(settings.getByText("Ring volume · 5%", { exact: true })).toBeVisible();
    await settings.getByRole("slider", { name: "Ring volume", exact: true }).focus();
    await page.keyboard.press("End");
    for (let step = 0; step < 4; step++) await page.keyboard.press("ArrowLeft");
    await expect(settings.getByText("Ring volume · 80%", { exact: true })).toBeVisible();
    await captureMeetingScreen(page, theme, "ring-settings");
    await settings.getByRole("button", { name: "Done", exact: true }).click();
    await enablePreview(page);
    await page
      .getByRole("button", { name: "Join meeting", exact: true })
      .filter({ hasText: /^Join meeting$/ })
      .click();
    const room = page.getByRole("region", { name: "Meeting in Design sync", exact: true });
    await expect(room).toBeVisible();
    const guest = await client(actors.member);
    isolateContext(guest.page);
    await guest.page.context().grantPermissions(["camera", "microphone"]);
    await visit(guest, channel.id);
    await guest.page
      .getByRole("group", { name: "Conversation call", exact: true })
      .getByRole("button", { name: "Join call", exact: true })
      .click();
    await enablePreview(guest.page);
    await guest.page
      .getByRole("button", { name: "Join meeting", exact: true })
      .filter({ hasText: /^Join meeting$/ })
      .click();
    await expect(room.getByRole("button", { name: "Participants, 2", exact: true })).toBeVisible();
    await expect
      .poll(async () => (await readMediaProbe(page)).inboundVideoFrames, {
        message: "The host decodes video received through the real SFU",
        timeout: 45_000,
      })
      .toBeGreaterThan(0);
    const cameraTrack = await room
      .getByLabel("Your camera preview", { exact: true })
      .evaluateHandle((video: HTMLVideoElement) => {
        if (!(video.srcObject instanceof MediaStream))
          throw new Error("The local camera is not attached.");
        const track = video.srcObject.getVideoTracks().at(0);
        if (!track) throw new Error("The local camera track is missing.");
        return track;
      });
    await captureMeetingScreen(page, theme, "workspace-expanded-synthetic-media");
    await page
      .getByRole("navigation", { name: "Apps", exact: true })
      .getByRole("link", { name: "Tasks", exact: true })
      .click();
    const bar = page.getByRole("region", { name: "Ongoing meeting", exact: true });
    await expect(bar).toBeVisible();
    await expect(room).toBeHidden();
    await expect(page).toHaveURL(/\/tasks/);
    await expect(page.getByText("Review onboarding flow", { exact: true })).toBeVisible();
    await expect(bar.getByRole("button", { name: "Mute microphone", exact: true })).toBeVisible();
    await captureMeetingScreen(page, theme, "working-in-tasks-synthetic-media");
    const before = await readMediaProbe(page);
    await bar.getByRole("button", { name: "Open call", exact: true }).click();
    const popupPromise = page.waitForEvent("popup");
    await room.getByRole("button", { name: "Pop out call", exact: true }).click();
    const popup = await popupPromise;
    const popupRoom = popup.getByRole("region", { name: "Meeting in Design sync", exact: true });
    await expect(popupRoom).toBeVisible();
    await expect(
      popupRoom.getByRole("button", { name: "Mute microphone", exact: true }),
    ).toBeVisible();
    const remoteVideo = popupRoom.getByLabel("Participant video", { exact: true });
    await expect
      .poll(() => remoteVideo.evaluate((video: HTMLVideoElement) => video.videoWidth))
      .toBeGreaterThan(0);
    const frameTime = await remoteVideo.evaluate((video: HTMLVideoElement) => video.currentTime);
    await expect
      .poll(() => remoteVideo.evaluate((video: HTMLVideoElement) => video.currentTime))
      .toBeGreaterThan(frameTime);
    await captureMeetingScreen(popup, theme, "popout-synthetic-media");
    expect((await readMediaProbe(page)).peers).toBe(before.peers);
    expect(joins).toBe(1);
    expect(await cameraTrack.evaluate((track) => track.readyState)).toBe("live");
    await expect(bar.getByRole("button", { name: "Show call window", exact: true })).toBeVisible();
    await popup.close();
    await expect(room).toBeVisible();
    const secondPopupPromise = page.waitForEvent("popup");
    await room.getByRole("button", { name: "Pop out call", exact: true }).click();
    const secondPopup = await secondPopupPromise;
    await expect(
      secondPopup.getByRole("region", { name: "Meeting in Design sync", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("navigation", { name: "Apps", exact: true })
      .getByRole("link", { name: "Messages", exact: true })
      .click();
    await page
      .getByRole("group", { name: "Conversation call", exact: true })
      .getByRole("button", { name: "Return to call", exact: true })
      .click();
    await expect(room).toBeVisible();
    await expect.poll(() => secondPopup.isClosed()).toBe(true);
    expect(joins).toBe(1);
    await room.getByRole("button", { name: "Back to workspace", exact: true }).click();
    await page
      .getByRole("navigation", { name: "Apps", exact: true })
      .getByRole("link", { name: "Tasks", exact: true })
      .click();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(bar.getByRole("button", { name: "Leave meeting", exact: true })).toBeInViewport();
    await captureMeetingScreen(page, theme, "compact-narrow");
    await bar.getByRole("button", { name: "Leave meeting", exact: true }).click();
    await expect(bar).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "Leave meeting?", exact: true })).toHaveCount(0);
    await expect.poll(() => cameraTrack.evaluate((track) => track.readyState)).toBe("ended");
    const guestRoom = guest.page.getByRole("region", {
      name: "Meeting in Design sync",
      exact: true,
    });
    await expect(guestRoom).toBeVisible();
    await guestRoom.getByRole("button", { name: "Leave", exact: true }).click();

    await page.setViewportSize({ width: 1440, height: 900 });
    await page
      .getByRole("navigation", { name: "Apps", exact: true })
      .getByRole("link", { name: "Messages", exact: true })
      .click();
    await page.goto(`/messages?workspaceId=${account.organizationId}&conversationId=${channel.id}`);
    await page.getByRole("button", { name: "Start call", exact: true }).click();
    await page
      .getByRole("button", { name: "Join meeting", exact: true })
      .filter({ hasText: /^Join meeting$/ })
      .click();
    await expect(room).toBeVisible();
    await room.getByRole("button", { name: "Leave", exact: true }).click();
    await expect(room).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "Leave meeting?", exact: true })).toHaveCount(0);
  });
}
