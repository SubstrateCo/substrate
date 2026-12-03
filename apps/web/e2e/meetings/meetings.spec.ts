import { isolateContext, post, test, visit } from "../test-support/fixtures";
import {
  installMediaProbe,
  installSyntheticScreen,
  readMediaDiagnostics,
  readMediaProbe,
  usePortraitScreen,
} from "./media-probe";
import {
  captureMeetingScreen,
  enablePreview,
  expectMeetingControlsInView,
  expectStagedVideo,
  meetingChannel,
  meetingThemes,
  setMeetingTheme,
} from "./test-support";
import { expect, type Locator } from "@playwright/test";

test.use({
  channel: "chromium",
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  },
});

async function expectAdvancingCameraVideo(video: Locator, message: string) {
  await expect(video).toBeVisible();
  const initialTime = await video.evaluate((element: HTMLVideoElement) => element.currentTime);
  await expect
    .poll(
      () =>
        video.evaluate((element: HTMLVideoElement, since) => {
          const hasDimensions = element.videoWidth > 0 && element.videoHeight > 0;
          if (
            !hasDimensions ||
            element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
            element.currentTime <= since
          )
            return false;
          const canvas = document.createElement("canvas");
          canvas.width = 32;
          canvas.height = 32;
          const context = canvas.getContext("2d");
          if (!context) throw new Error("Camera-frame sampling requires a 2D canvas.");
          try {
            context.drawImage(element, 0, 0, canvas.width, canvas.height);
            const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
            let luminance = 0;
            for (let index = 0; index < data.length; index += 4)
              luminance +=
                0.2126 * data[index]! + 0.7152 * data[index + 1]! + 0.0722 * data[index + 2]!;
            // The native synthetic camera is green; advancing black frames are a regression.
            return luminance / (canvas.width * canvas.height) > 8;
          } catch (error) {
            // A track can replace its frame between the readiness check and draw.
            if (error instanceof DOMException && error.name === "InvalidStateError") return false;
            throw error;
          }
        }, initialTime),
      { message, timeout: 30_000 },
    )
    .toBe(true);
}

for (const theme of meetingThemes) {
  test(`creates an ordinary private channel with a header call action (${theme})`, async ({
    account,
    client,
  }) => {
    const host = await client(account);
    await setMeetingTheme(host.page, theme);
    await visit(host);
    await host.page
      .getByRole("complementary", { name: "Conversations", exact: true })
      .getByRole("button", { name: "New channel", exact: true })
      .click();
    const name = "Product review";
    await host.page.getByLabel("Channel name", { exact: true }).fill(name);
    await expect(
      host.page.getByRole("checkbox", { name: "Enable meetings", exact: true }),
    ).toHaveCount(0);
    await host.page
      .getByRole("checkbox", { name: "Make this channel private", exact: true })
      .check();
    await expect(
      host.page.getByRole("checkbox", { name: "Enable meetings", exact: true }),
    ).toHaveCount(0);
    await captureMeetingScreen(host.page, theme, "new-private-channel");
    await host.page.getByRole("button", { name: "Create channel", exact: true }).click();
    await expect(
      host.page.getByRole("textbox", { name: `Message ${name}`, exact: true }),
    ).toBeVisible();
    await expect(
      host.page
        .getByRole("group", { name: "Conversation call", exact: true })
        .getByRole("button", { name: "Start call", exact: true }),
    ).toBeEnabled();
    await captureMeetingScreen(host.page, theme, "new-private-channel-call-entry");
  });

  test(`private channel call uses real RTP and thread chat (${theme})`, async ({
    actors,
    client,
  }) => {
    test.setTimeout(180_000);
    const channel = await meetingChannel(actors.sender, [actors.member]);
    const host = await client(actors.sender);
    const guest = await client(actors.member);
    for (const user of [host, guest]) {
      isolateContext(user.page);
      await user.page.context().grantPermissions(["camera", "microphone"]);
      await setMeetingTheme(user.page, theme);
      await installMediaProbe(user.page);
      await installSyntheticScreen(user.page);
    }
    try {
      await visit(host, channel.id);
      const page = host.page;
      await expect(
        page.getByRole("textbox", { name: `Message ${channel.name}`, exact: true }),
      ).toBeVisible();
      await expect(page.getByRole("button", { name: "Start call", exact: true })).toBeEnabled();
      await captureMeetingScreen(page, theme, "private-channel-call-entry");
      await page.getByRole("button", { name: "Start call", exact: true }).click();
      await expect(
        page.getByRole("heading", { name: "Ready to join?", exact: true }),
      ).toBeVisible();
      await captureMeetingScreen(page, theme, "prejoin");
      await page.getByRole("button", { name: "Device settings", exact: true }).click();
      const devices = page.getByRole("dialog", { name: "Device settings", exact: true });
      await expect(
        devices.getByRole("combobox", { name: "Microphone", exact: true }),
      ).toBeVisible();
      await expect(devices.getByRole("combobox", { name: "Camera", exact: true })).toBeVisible();
      await captureMeetingScreen(page, theme, "device-settings-synthetic-media");
      await devices.getByRole("button", { name: "Done", exact: true }).click();
      await enablePreview(page);
      await expect(page.locator("video").first()).toBeVisible();
      await captureMeetingScreen(page, theme, "prejoin-synthetic-media");
      await page
        .getByRole("button", { name: "Join meeting", exact: true })
        .filter({ hasText: /^Join meeting$/ })
        .click();
      const room = page.getByRole("region", { name: `Meeting in ${channel.name}`, exact: true });
      await expect(room.getByText("You’re the first one here", { exact: true })).toBeVisible();
      await expectAdvancingCameraVideo(
        room.getByLabel("Your camera preview", { exact: true }),
        "The solo local preview decodes advancing, nonblack video before capture",
      );
      await captureMeetingScreen(page, theme, "solo-waiting-synthetic-media");
      expect(
        (await readMediaProbe(page)).outboundPackets,
        "Solo preview does not publish RTP",
      ).toBe(0);
      // The next renewal runs every 5s; allow two intervals for scheduling and its response.
      await page.waitForResponse(
        (response) => response.url().endsWith("/meetings/heartbeat") && response.ok(),
        { timeout: 10_000 },
      );
      expect(
        (await readMediaProbe(page)).outboundPackets,
        "Solo meeting sends no RTP after its heartbeat",
      ).toBe(0);

      await visit(guest, channel.id);
      await room.getByRole("button", { name: "Call channel members", exact: true }).click();
      await expect(room.getByRole("button", { name: "Cancel ringing", exact: true })).toBeVisible();
      const incoming = guest.page.getByRole("region", {
        name: "Incoming meeting call",
        exact: true,
      });
      await expect(
        incoming.getByText(`${actors.sender.name} is calling`, { exact: true }),
      ).toBeVisible();
      await captureMeetingScreen(page, theme, "outgoing-call-synthetic-media");
      await captureMeetingScreen(guest.page, theme, "incoming-call");
      await incoming.getByRole("button", { name: "Decline", exact: true }).click();
      await expect(incoming).toHaveCount(0);
      await expect(
        room.getByRole("button", { name: "Call channel members", exact: true }),
      ).toBeVisible();
      await guest.page
        .getByRole("region", { name: "Call", exact: true })
        .getByRole("button", { name: "Join call", exact: true })
        .click();
      await expect(
        guest.page.getByRole("heading", { name: "Ready to join?", exact: true }),
      ).toBeVisible();
      await enablePreview(guest.page);
      await guest.page
        .getByRole("button", { name: "Join meeting", exact: true })
        .filter({ hasText: /^Join meeting$/ })
        .click();
      for (const user of [host, guest]) {
        await expect
          .poll(async () => (await readMediaProbe(user.page)).inboundVideoFrames, {
            message: `${user.actor.name} decodes video received through the real SFU`,
            timeout: 45_000,
          })
          .toBeGreaterThan(0);
        await expect
          .poll(async () => (await readMediaProbe(user.page)).inboundAudioPackets, {
            message: `${user.actor.name} receives audio RTP through the real SFU`,
            timeout: 45_000,
          })
          .toBeGreaterThan(0);
        expect((await readMediaProbe(user.page)).outboundPackets).toBeGreaterThan(0);
      }
      await expect(
        room.getByRole("button", { name: "Participants, 2", exact: true }),
      ).toBeVisible();
      const chat = room.getByRole("complementary", { name: "Meeting chat", exact: true });
      const reply = chat.getByRole("textbox", { name: "Reply in thread", exact: true });
      await expect(reply).toBeVisible();
      const callMessage = chat.getByRole("region", { name: "Call", exact: true });
      await expect(callMessage.getByText("Call in progress", { exact: true })).toBeVisible();
      await expect(callMessage.getByRole("button", { name: "Join call", exact: true })).toHaveCount(
        0,
      );
      await expect(chat.getByRole("button", { name: "Open thread", exact: true })).toHaveCount(0);
      const emptyThread = chat.getByRole("status").filter({ hasText: "No replies yet" });
      await expect(emptyThread).toBeVisible();
      await expect
        .poll(async () => {
          const notice = await emptyThread.locator('[data-slot="empty-header"]').boundingBox();
          const replies = emptyThread.locator("..");
          const root = await replies.locator(":scope > div").first().boundingBox();
          const pane = await replies.boundingBox();
          if (!notice || !root || !pane) return false;
          const centerX = notice.x + notice.width / 2;
          const centerY = notice.y + notice.height / 2;
          return (
            Math.abs(centerX - (pane.x + pane.width / 2)) < 2 &&
            Math.abs(centerY - (root.y + root.height + pane.y + pane.height) / 2) < 2
          );
        })
        .toBe(true);
      await captureMeetingScreen(page, theme, "call-message-empty-thread");
      await expect(
        chat.getByRole("textbox", { name: `Message ${channel.name}`, exact: true }),
      ).toHaveCount(0);
      const chatMessage = "Keep these review notes in the call thread.";
      await reply.fill(chatMessage);
      await reply.press("Enter");
      await expect(chat.getByText(chatMessage, { exact: true })).toBeVisible();
      await expect(
        guest.page
          .getByRole("complementary", { name: "Meeting chat", exact: true })
          .getByText(chatMessage, { exact: true }),
      ).toBeVisible();
      await captureMeetingScreen(page, theme, "multiparty-grid-synthetic-media");
      await page.setViewportSize({ width: 1100, height: 640 });
      await room.getByRole("button", { name: "Meeting chat", exact: true }).click();
      await expectMeetingControlsInView(room);
      await captureMeetingScreen(page, theme, "short-closed-pane-synthetic-media");
      await room.getByRole("button", { name: "Participants, 2", exact: true }).click();
      await expectMeetingControlsInView(room);
      await captureMeetingScreen(page, theme, "short-people-pane-synthetic-media");
      await room.getByRole("button", { name: "Meeting chat", exact: true }).click();
      await page.setViewportSize({ width: 900, height: 700 });
      await expectMeetingControlsInView(room);
      await captureMeetingScreen(page, theme, "narrow-chat-pane-synthetic-media");
      await page.setViewportSize({ width: 1440, height: 900 });
      await room.getByRole("button", { name: "Participants, 2", exact: true }).click();
      const participants = room.getByRole("complementary", { name: "Participants", exact: true });
      await expect(
        participants.getByText(`${actors.sender.name} (you)`, { exact: true }),
      ).toBeVisible();
      await expect(participants.getByText(actors.member.name, { exact: true })).toBeVisible();
      const remoteVideo = room
        .getByLabel(actors.member.name, { exact: true })
        .or(room.getByLabel(`${actors.member.name}, speaking`, { exact: true }))
        .locator("video");
      await expectAdvancingCameraVideo(
        remoteVideo,
        "The visible remote tile decodes advancing, nonblack video after restoring the stage",
      );
      await captureMeetingScreen(page, theme, "participants-synthetic-media");
      await room.getByRole("button", { name: "Share screen", exact: true }).click();
      await expect(room.getByText(/^You (is|are) sharing$/)).toBeVisible();
      await expect(
        guest.page.getByText(`${actors.sender.name} is sharing`, { exact: true }),
      ).toBeVisible();
      await expect
        .poll(async () => (await readMediaProbe(guest.page)).decodedVideoStreams, {
          message: "The guest decodes the screen share as well as the host camera",
          timeout: 30_000,
        })
        .toBeGreaterThanOrEqual(2);
      await expectStagedVideo(guest.page, false);
      await captureMeetingScreen(guest.page, theme, "screen-stage-synthetic-media");
      await test.info().attach(`real-webrtc-rtp-${theme}`, {
        body: JSON.stringify(
          {
            source: "Synthetic camera, microphone, and screen input; real SFU WebRTC transport",
            host: await readMediaProbe(page),
            guest: await readMediaProbe(guest.page),
          },
          null,
          2,
        ),
        contentType: "application/json",
      });
      await room.getByRole("button", { name: "Stop sharing", exact: true }).click();
      await expect(
        guest.page.getByText(`${actors.sender.name} is sharing`, { exact: true }),
      ).toHaveCount(0);
      await usePortraitScreen(page);
      await room.getByRole("button", { name: "Share screen", exact: true }).click();
      await expect(
        guest.page.getByText(`${actors.sender.name} is sharing`, { exact: true }),
      ).toBeVisible();
      await expect
        .poll(async () => (await readMediaProbe(guest.page)).decodedVideoStreams, {
          message: "The guest decodes the portrait screen publication",
          timeout: 30_000,
        })
        .toBeGreaterThanOrEqual(2);
      await expectStagedVideo(guest.page, true);
      await captureMeetingScreen(guest.page, theme, "portrait-screen-stage-synthetic-media");
      await room.getByRole("button", { name: "Stop sharing", exact: true }).click();
      await room.getByRole("button", { name: "Back to workspace", exact: true }).click();
      const bar = page.getByRole("region", { name: "Ongoing meeting", exact: true });
      await expect(bar.getByText("2 in meeting", { exact: true })).toBeVisible();
      await expect(
        page.getByRole("textbox", { name: `Message ${channel.name}`, exact: true }),
      ).toBeVisible();
      await expect(page.getByText(chatMessage, { exact: true })).toHaveCount(0);
      await expect(
        page
          .getByRole("group", { name: "Conversation call", exact: true })
          .getByRole("button", { name: "Return to call", exact: true }),
      ).toBeEnabled();
      const channelCallMessage = page.getByRole("region", { name: "Call", exact: true });
      await expect(channelCallMessage.getByText("Call in progress", { exact: true })).toBeVisible();
      await expect(
        channelCallMessage.getByRole("button", { name: "Join call", exact: true }),
      ).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Open thread", exact: true })).toHaveCount(0);
      await captureMeetingScreen(page, theme, "compact-bar-synthetic-media");
      await bar.getByRole("button", { name: "Open call", exact: true }).click();
      if (!(await participants.isVisible()))
        await room.getByRole("button", { name: "Participants, 2", exact: true }).click();
      await participants
        .getByRole("button", { name: "End meeting for everyone", exact: true })
        .click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "End meeting", exact: true })
        .click();
      await expect(guest.page.getByText("This meeting has ended", { exact: true })).toBeVisible();
      await captureMeetingScreen(guest.page, theme, "ended-synthetic-media");
      await guest.page.getByRole("button", { name: "Back to channel", exact: true }).click();
      await expect(
        guest.page.getByRole("textbox", { name: `Message ${channel.name}`, exact: true }),
      ).toBeVisible();
      const endedCall = guest.page.getByRole("region", { name: "Call", exact: true });
      await expect(endedCall.getByText("Call ended", { exact: true })).toBeVisible();
      await expect(endedCall.getByRole("button")).toHaveCount(0);
      await captureMeetingScreen(guest.page, theme, "ended-call-message");
    } finally {
      const [hostDiagnostics, guestDiagnostics] = await Promise.all([
        readMediaDiagnostics(host.page),
        readMediaDiagnostics(guest.page),
      ]);
      await test.info().attach(`real-webrtc-diagnostics-${theme}`, {
        body: JSON.stringify(
          {
            source: "Synthetic inputs; real browser WebRTC and SFU transport",
            capturedAt: new Date().toISOString(),
            host: hostDiagnostics,
            guest: guestDiagnostics,
          },
          null,
          2,
        ),
        contentType: "application/json",
      });
    }
  });
}

for (const theme of meetingThemes) {
  test(`an existing public channel supports calls without enablement (${theme})`, async ({
    actors,
    client,
  }) => {
    const channel = await post<{ id: string; name: string }>(
      actors.sender,
      "messaging/conversations",
      {
        kind: "channel",
        name: "Team updates",
        private: false,
        emails: [],
        shareHistory: true,
      },
    );
    const host = await client(actors.sender);
    await setMeetingTheme(host.page, theme);
    await visit(host, channel.id);
    await expect(host.page.getByRole("button", { name: "Start call", exact: true })).toBeEnabled();
    await expect(
      host.page.getByRole("textbox", { name: `Message #${channel.name}`, exact: true }),
    ).toBeVisible();
    await captureMeetingScreen(host.page, theme, "public-channel-call-entry");
    await host.page.getByRole("button", { name: "Start call", exact: true }).click();
    await expect(
      host.page.getByRole("heading", { name: "Ready to join?", exact: true }),
    ).toBeVisible();
    await host.page.getByRole("button", { name: "Cancel", exact: true }).click();
  });

  test(`browser device denial leaves a usable prejoin screen (${theme})`, async ({
    actors,
    client,
  }) => {
    const channel = await meetingChannel(actors.sender);
    const host = await client(actors.sender);
    isolateContext(host.page);
    // Grant unrelated permission so Chromium denies camera/microphone without a prompt.
    await host.page.context().grantPermissions(["notifications"]);
    await setMeetingTheme(host.page, theme);
    await visit(host, channel.id);
    await host.page.getByRole("button", { name: "Start call", exact: true }).click();
    await host.page.getByRole("button", { name: "Turn camera on", exact: true }).click();
    await expect(host.page.getByRole("alert")).toContainText(/denied|permission|not allowed/i);
    await expect(host.page.locator("video")).toHaveCount(0);
    await expect(
      host.page.getByRole("button", { name: "Join meeting", exact: true }),
    ).toBeEnabled();
    await captureMeetingScreen(host.page, theme, "browser-device-denied");
    await host.page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(
      host.page.getByRole("textbox", { name: `Message ${channel.name}`, exact: true }),
    ).toBeVisible();
  });
}
