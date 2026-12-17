import type { MeetingSnapshot } from "@substrate/contracts/meetings";

import {
  inviteMember,
  isolateContext,
  post,
  test,
  visit,
  type Actor,
} from "../test-support/fixtures";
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
  openMeetingWindow,
  reviewThemes,
  realMediaBrowserArgs,
  setMeetingTheme,
} from "./test-support";
import { expect, type Locator } from "@playwright/test";

test.use({
  channel: "chromium",
  launchOptions: {
    args: realMediaBrowserArgs,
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

for (const theme of reviewThemes("light")) {
  // One real call covers the two-person RTP journey and the three-person mixed-camera layout.
  test(`private channel call uses real RTP and thread chat, and a three-person mixed-camera meeting fits a short renderer (${theme})`, async ({
    account,
    actors,
    client,
  }) => {
    // Includes waiting out one 30 s start ring.
    test.setTimeout(220_000);
    const longName = "Alexandra Montgomery-Wellington · Product and customer operations";
    const renamed = await account.request.post("/api/auth/update-user", {
      data: { name: longName },
    });
    expect(renamed.ok(), await renamed.text()).toBe(true);
    const invitation = await inviteMember(actors.sender, account.email);
    const accepted = await account.request.post("/api/auth/organization/accept-invitation", {
      data: { invitationId: invitation.id },
    });
    expect(accepted.ok(), await accepted.text()).toBe(true);
    const activated = await account.request.post("/api/auth/organization/set-active", {
      data: { organizationId: actors.sender.organizationId },
    });
    expect(activated.ok(), await activated.text()).toBe(true);
    const third: Actor = {
      ...account,
      name: longName,
      organizationId: actors.sender.organizationId,
      organizationName: actors.sender.organizationName,
      state: await account.request.storageState(),
    };
    const channel = await meetingChannel(actors.sender, [actors.member, third]);
    const host = await client(actors.sender);
    const guest = await client(actors.member);
    const thirdGuest = await client(third);
    for (const user of [host, guest, thirdGuest]) {
      isolateContext(user.page);
      await user.page.context().grantPermissions(["camera", "microphone"]);
      await setMeetingTheme(user.page, theme);
      await installMediaProbe(user.page);
      if (user !== thirdGuest) await installSyntheticScreen(user.page);
    }
    // Each call runs in its person's meeting window. Until it opens, diagnostics read the workspace.
    const page = host.page;
    let meeting = host.page;
    let guestMeeting = guest.page;
    try {
      await visit(host, channel.id);
      await expect(
        page.getByRole("textbox", { name: `Message ${channel.name}`, exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Start video call", exact: true }),
      ).toBeEnabled();
      await captureMeetingScreen(page, theme, "private-channel-call-entry");
      meeting = await openMeetingWindow(
        page,
        page.getByRole("button", { name: "Start video call", exact: true }),
      );
      await expect(
        meeting.getByRole("heading", { name: "Ready to join?", exact: true }),
      ).toBeVisible();
      await captureMeetingScreen(meeting, theme, "prejoin");
      await meeting.getByRole("button", { name: "Device settings", exact: true }).click();
      const devices = meeting.getByRole("dialog", { name: "Device settings", exact: true });
      await expect(
        devices.getByRole("combobox", { name: "Microphone", exact: true }),
      ).toBeVisible();
      await expect(devices.getByRole("combobox", { name: "Camera", exact: true })).toBeVisible();
      await captureMeetingScreen(meeting, theme, "device-settings-synthetic-media");
      await devices.getByRole("button", { name: "Done", exact: true }).click();
      await enablePreview(meeting);
      await expect(meeting.locator("video").first()).toBeVisible();
      await captureMeetingScreen(meeting, theme, "prejoin-synthetic-media");
      await meeting
        .getByRole("button", { name: "Join meeting", exact: true })
        .filter({ hasText: /^Join meeting$/ })
        .click();
      const room = meeting.getByRole("region", {
        name: `Meeting in ${channel.name}`,
        exact: true,
      });
      // Starting the call rings the other members at once; no second step.
      await expect(room.getByText(/^Calling .+…$/)).toBeVisible();
      await expect(room.getByText("Waiting for someone to join", { exact: true })).toBeVisible();
      await expectAdvancingCameraVideo(
        room.getByLabel("Your camera preview", { exact: true }),
        "The solo local preview decodes advancing, nonblack video before capture",
      );
      await captureMeetingScreen(meeting, theme, "solo-waiting-synthetic-media");
      expect(
        (await readMediaProbe(meeting)).outboundPackets,
        "Solo preview does not publish RTP",
      ).toBe(0);
      // The next renewal runs every 5s; allow two intervals for scheduling and its response.
      await meeting.waitForResponse(
        (response) => response.url().endsWith("/meetings/heartbeat") && response.ok(),
        { timeout: 10_000 },
      );
      expect(
        (await readMediaProbe(meeting)).outboundPackets,
        "Solo meeting sends no RTP after its heartbeat",
      ).toBe(0);

      // The camera-off third guest joins first, which ends their ring. Their media connects while
      // the member's ring runs.
      await visit(thirdGuest, channel.id);
      const thirdMeeting = await openMeetingWindow(
        thirdGuest.page,
        thirdGuest.page
          .getByRole("group", { name: "Conversation call", exact: true })
          .getByRole("button", { name: "Join call", exact: true }),
      );
      await expect(
        thirdMeeting.getByRole("heading", { name: "Ready to join?", exact: true }),
      ).toBeVisible();
      await thirdMeeting
        .getByRole("button", { name: "Join meeting", exact: true })
        .filter({ hasText: /^Join meeting$/ })
        .click();

      // The member never saw the start ring. After it ends, the Participants panel offers to
      // call them again; a decline there shows as declined with the same action.
      const chatOpen =
        (await room
          .getByRole("button", { name: "Meeting chat", exact: true })
          .getAttribute("aria-pressed")) === "true";
      await room.getByRole("button", { name: /^Participants, \d+$/ }).click();
      const people = room.getByRole("complementary", { name: "Participants", exact: true });
      const absentMember = people.getByRole("listitem").filter({ hasText: actors.member.name });
      const callAgain = people.getByRole("button", {
        name: `Call again ${actors.member.name}`,
        exact: true,
      });
      await expect(absentMember.getByText("No answer", { exact: true })).toBeVisible({
        timeout: 35_000,
      });
      await visit(guest, channel.id);
      await callAgain.click();
      await expect(absentMember.getByText("Calling…", { exact: true })).toBeVisible();
      const incoming = guest.page.getByRole("region", {
        name: "Incoming meeting call",
        exact: true,
      });
      await expect(
        incoming.getByText(`${actors.sender.name} is calling`, { exact: true }),
      ).toBeVisible();
      await captureMeetingScreen(meeting, theme, "outgoing-call-synthetic-media");
      await captureMeetingScreen(guest.page, theme, "incoming-call");
      await incoming.getByRole("button", { name: "Decline", exact: true }).click();
      await expect(incoming).toHaveCount(0);
      await expect(absentMember.getByText("Declined", { exact: true })).toBeVisible();
      await expect(callAgain).toBeEnabled();
      const declinedPreview = guest.page
        .context()
        .pages()
        .find((page) => new URL(page.url()).pathname === "/meeting");
      expect(declinedPreview).toBeDefined();
      await expect(
        declinedPreview!.getByRole("heading", { name: "This meeting has ended", exact: true }),
      ).toBeVisible();
      await declinedPreview!.getByRole("button", { name: "Close window", exact: true }).click();
      await expect.poll(() => declinedPreview!.isClosed()).toBe(true);
      await expect(
        guest.page
          .getByRole("group", { name: "Conversation call", exact: true })
          .getByRole("button", { name: "Join call", exact: true }),
      ).toBeVisible();
      await captureMeetingScreen(meeting, theme, "declined-call-again-synthetic-media");
      if (chatOpen) await room.getByRole("button", { name: "Meeting chat", exact: true }).click();
      else await people.getByRole("button", { name: "Close participants", exact: true }).click();
      guestMeeting = await openMeetingWindow(
        guest.page,
        guest.page
          .getByRole("region", { name: "Call", exact: true })
          .getByRole("button", { name: "Join call", exact: true }),
      );
      await expect(
        guestMeeting.getByRole("heading", { name: "Ready to join?", exact: true }),
      ).toBeVisible();
      await enablePreview(guestMeeting);
      await guestMeeting
        .getByRole("button", { name: "Join meeting", exact: true })
        .filter({ hasText: /^Join meeting$/ })
        .click();
      for (const [user, window] of [
        [host, meeting],
        [guest, guestMeeting],
      ] as const) {
        await expect
          .poll(async () => (await readMediaProbe(window)).inboundVideoFrames, {
            message: `${user.actor.name} decodes video received through the real SFU`,
            timeout: 45_000,
          })
          .toBeGreaterThan(0);
        await expect
          .poll(async () => (await readMediaProbe(window)).inboundAudioPackets, {
            message: `${user.actor.name} receives audio RTP through the real SFU`,
            timeout: 45_000,
          })
          .toBeGreaterThan(0);
        expect((await readMediaProbe(window)).outboundPackets).toBeGreaterThan(0);
      }
      await expect
        .poll(async () => (await readMediaProbe(thirdMeeting)).inboundVideoFrames, {
          message: "Camera-off participants still receive the host's real video",
          timeout: 45_000,
        })
        .toBeGreaterThan(0);
      await expect(
        room.getByRole("button", { name: "Participants, 3", exact: true }),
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
      await captureMeetingScreen(meeting, theme, "call-message-empty-thread");
      await expect(
        chat.getByRole("textbox", { name: `Message ${channel.name}`, exact: true }),
      ).toHaveCount(0);
      const chatMessage = "Keep these review notes in the call thread.";
      await reply.fill(chatMessage);
      await reply.press("Enter");
      await expect(chat.getByText(chatMessage, { exact: true })).toBeVisible();
      await expect(
        guestMeeting
          .getByRole("complementary", { name: "Meeting chat", exact: true })
          .getByText(chatMessage, { exact: true }),
      ).toBeVisible();
      await captureMeetingScreen(meeting, theme, "multiparty-grid-synthetic-media");
      await meeting.setViewportSize({ width: 1100, height: 640 });
      await room.getByRole("button", { name: "Meeting chat", exact: true }).click();
      await expectMeetingControlsInView(room);
      await captureMeetingScreen(meeting, theme, "short-closed-pane-synthetic-media");
      await room.getByRole("button", { name: "Participants, 3", exact: true }).click();
      await expectMeetingControlsInView(room);
      await captureMeetingScreen(meeting, theme, "short-people-pane-synthetic-media");
      await room.getByRole("button", { name: "Meeting chat", exact: true }).click();
      await meeting.setViewportSize({ width: 900, height: 700 });
      await expectMeetingControlsInView(room);
      await captureMeetingScreen(meeting, theme, "narrow-chat-pane-synthetic-media");
      await meeting.setViewportSize({ width: 1440, height: 900 });
      await room.getByRole("button", { name: "Participants, 3", exact: true }).click();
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
      await captureMeetingScreen(meeting, theme, "participants-synthetic-media");
      await room.getByRole("button", { name: "Share screen", exact: true }).click();
      await expect(room.getByText(/^You (is|are) sharing$/)).toBeVisible();
      await expect(
        guestMeeting.getByText(`${actors.sender.name} is sharing`, { exact: true }),
      ).toBeVisible();
      await expect
        .poll(async () => (await readMediaProbe(guestMeeting)).decodedVideoStreams, {
          message: "The guest decodes the screen share as well as the host camera",
          timeout: 30_000,
        })
        .toBeGreaterThanOrEqual(2);
      await expectStagedVideo(guestMeeting, false);
      await captureMeetingScreen(guestMeeting, theme, "screen-stage-synthetic-media");
      await test.info().attach(`real-webrtc-rtp-${theme}`, {
        body: JSON.stringify(
          {
            source: "Synthetic camera, microphone, and screen input; real SFU WebRTC transport",
            host: await readMediaProbe(meeting),
            guest: await readMediaProbe(guestMeeting),
          },
          null,
          2,
        ),
        contentType: "application/json",
      });
      await room.getByRole("button", { name: "Stop sharing", exact: true }).click();
      await expect(
        guestMeeting.getByText(`${actors.sender.name} is sharing`, { exact: true }),
      ).toHaveCount(0);
      await usePortraitScreen(meeting);
      await room.getByRole("button", { name: "Share screen", exact: true }).click();
      await expect(
        guestMeeting.getByText(`${actors.sender.name} is sharing`, { exact: true }),
      ).toBeVisible();
      await expect
        .poll(async () => (await readMediaProbe(guestMeeting)).decodedVideoStreams, {
          message: "The guest decodes the portrait screen publication",
          timeout: 30_000,
        })
        .toBeGreaterThanOrEqual(2);
      await expectStagedVideo(guestMeeting, true);
      await captureMeetingScreen(guestMeeting, theme, "portrait-screen-stage-synthetic-media");
      await room.getByRole("button", { name: "Stop sharing", exact: true }).click();

      await test.step("three-person mixed-camera meeting fits a short renderer", async () => {
        const people = room.getByRole("button", { name: "Participants, 3", exact: true });
        await meeting.setViewportSize({ width: 1280, height: 640 });
        // Start from a closed side pane, as a room with the chat closed.
        await people.click();
        await expect(people).toHaveAttribute("aria-pressed", "false");
        await expectMeetingControlsInView(room);
        await expect(
          room.getByRole("button", { name: `Focus ${longName}`, exact: true }),
        ).toBeVisible();
        await captureMeetingScreen(
          meeting,
          theme,
          "three-person-long-name-mixed-camera-short-synthetic-media",
        );
        await room.getByRole("button", { name: `Focus ${longName}`, exact: true }).click();
        await expect(
          room.getByRole("button", { name: "Show everyone", exact: true }),
        ).toBeVisible();
        await expectMeetingControlsInView(room);
        await captureMeetingScreen(meeting, theme, "focused-participant-short-synthetic-media");
        await room.getByRole("button", { name: "Show everyone", exact: true }).click();
        await expect(people).toBeVisible();
        await people.click();
        await expectMeetingControlsInView(room);
        await captureMeetingScreen(meeting, theme, "three-person-people-short-synthetic-media");
        await room
          .getByRole("button", { name: `Remove ${actors.member.name}`, exact: true })
          .click();
        const remove = meeting.getByRole("dialog", {
          name: `Remove ${actors.member.name}?`,
          exact: true,
        });
        await expect(
          remove.getByRole("button", { name: "Remove participant", exact: true }),
        ).toBeVisible();
        await captureMeetingScreen(meeting, theme, "remove-participant-confirm-synthetic-media");
        await remove.getByRole("button", { name: "Cancel", exact: true }).click();

        const snapshotResponse = await actors.sender.request.get("/api/v1/meetings/snapshot", {
          params: { organizationId: actors.sender.organizationId, conversationId: channel.id },
        });
        expect(snapshotResponse.ok(), await snapshotResponse.text()).toBe(true);
        const { data: snapshot }: { data: MeetingSnapshot } = await snapshotResponse.json();
        const revokedActor = snapshot.call?.participants.find(
          (participant) => participant.displayName === longName,
        );
        expect(
          revokedActor,
          "The third account is present before its channel access is revoked",
        ).toBeDefined();
        const revoked = await actors.sender.request.post("/api/v1/messaging/members/remove", {
          data: {
            organizationId: actors.sender.organizationId,
            conversationId: channel.id,
            actorId: revokedActor!.actorId,
          },
        });
        expect(revoked.ok(), await revoked.text()).toBe(true);
        const removedPage = thirdMeeting;
        await expect(
          removedPage.getByText("You were removed from this meeting", { exact: true }),
        ).toBeVisible();
        await expect(
          removedPage.getByRole("button", { name: "Reconnect", exact: true }),
        ).toHaveCount(0);
        await expect(
          removedPage.getByRole("region", { name: `Meeting in ${channel.name}`, exact: true }),
        ).toHaveCount(0);
        await expect(removedPage.locator("video")).toHaveCount(0);
        await captureMeetingScreen(removedPage, theme, "channel-access-revoked");
        await meeting.setViewportSize({ width: 1440, height: 900 });
      });

      // The workspace keeps the channel, with the call thread only in the meeting window.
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
      await captureMeetingScreen(page, theme, "workspace-during-call-synthetic-media");
      if (!(await participants.isVisible()))
        await room.getByRole("button", { name: "Participants, 2", exact: true }).click();
      await room.getByRole("button", { name: "End meeting for everyone", exact: true }).click();
      await captureMeetingScreen(meeting, theme, "end-everyone-confirm-synthetic-media");
      await meeting
        .getByRole("dialog")
        .getByRole("button", { name: "End meeting", exact: true })
        .click();
      await expect(guestMeeting.getByText("This meeting has ended", { exact: true })).toBeVisible();
      await captureMeetingScreen(guestMeeting, theme, "ended-synthetic-media");
      await Promise.all([
        guestMeeting.waitForEvent("close"),
        guestMeeting.getByRole("button", { name: "Close window", exact: true }).click(),
      ]);
      await expect(
        guest.page.getByRole("textbox", { name: `Message ${channel.name}`, exact: true }),
      ).toBeVisible();
      const endedCall = guest.page.getByRole("region", { name: "Call", exact: true });
      await expect(endedCall.getByText("Call ended", { exact: true })).toBeVisible();
      await expect(endedCall.getByRole("button", { name: "Join call", exact: true })).toHaveCount(
        0,
      );
      await captureMeetingScreen(guest.page, theme, "ended-call-message");
    } finally {
      const [hostDiagnostics, guestDiagnostics] = await Promise.all([
        readMediaDiagnostics(meeting),
        readMediaDiagnostics(guestMeeting),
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

// One account covers every single-person call entry point; none of them sends media.
for (const theme of reviewThemes("dark")) {
  test(`private and public channels offer calls without enablement, and browser device denial leaves a usable prejoin screen (${theme})`, async ({
    account,
    client,
  }) => {
    const host = await client(account);
    isolateContext(host.page);
    // Grant unrelated permission so Chromium denies camera/microphone without a prompt.
    await host.page.context().grantPermissions(["notifications"]);
    await setMeetingTheme(host.page, theme);

    await test.step("an ordinary private channel has a header call action", async () => {
      await visit(host);
      await host.page
        .getByRole("complementary", { name: "Conversations", exact: true })
        .getByRole("button", { name: "Create channel or section", exact: true })
        .click();
      const name = "Product review";
      await host.page.getByLabel("Channel name", { exact: true }).fill(name);
      await host.page
        .getByRole("checkbox", { name: "Make this channel private", exact: true })
        .check();
      await captureMeetingScreen(host.page, theme, "new-private-channel");
      await host.page.getByRole("button", { name: "Create channel", exact: true }).click();
      await expect(
        host.page.getByRole("textbox", { name: `Message ${name}`, exact: true }),
      ).toBeVisible();
      await expect(
        host.page
          .getByRole("group", { name: "Conversation call", exact: true })
          .getByRole("button", { name: "Start video call", exact: true }),
      ).toBeEnabled();
      await captureMeetingScreen(host.page, theme, "new-private-channel-call-entry");
    });

    await test.step("an existing public channel supports calls without enablement", async () => {
      const channel = await post<{ id: string; name: string }>(account, "messaging/conversations", {
        kind: "channel",
        name: "Team updates",
        private: false,
        emails: [],
      });
      await visit(host, channel.id);
      await expect(
        host.page.getByRole("button", { name: "Start video call", exact: true }),
      ).toBeEnabled();
      await expect(
        host.page.getByRole("textbox", { name: `Message #${channel.name}`, exact: true }),
      ).toBeVisible();
      await captureMeetingScreen(host.page, theme, "public-channel-call-entry");
      const meeting = await openMeetingWindow(
        host.page,
        host.page.getByRole("button", { name: "Start video call", exact: true }),
      );
      await expect(
        meeting.getByRole("heading", { name: "Ready to join?", exact: true }),
      ).toBeVisible();
      await Promise.all([
        meeting.waitForEvent("close"),
        meeting.getByRole("button", { name: "Cancel", exact: true }).click(),
      ]);
    });

    await test.step("browser device denial leaves a usable prejoin screen", async () => {
      const channel = await meetingChannel(account, [], "Device check");
      await visit(host, channel.id);
      const meeting = await openMeetingWindow(
        host.page,
        host.page.getByRole("button", { name: "Start video call", exact: true }),
      );
      await meeting.getByRole("button", { name: "Turn camera on", exact: true }).click();
      await expect(meeting.getByRole("alert")).toContainText(/denied|permission|not allowed/i);
      await expect(meeting.locator("video")).toHaveCount(0);
      await expect(
        meeting.getByRole("button", { name: "Join meeting", exact: true }),
      ).toBeEnabled();
      await captureMeetingScreen(meeting, theme, "browser-device-denied");
      await Promise.all([
        meeting.waitForEvent("close"),
        meeting.getByRole("button", { name: "Cancel", exact: true }).click(),
      ]);
      await expect(
        host.page.getByRole("textbox", { name: `Message ${channel.name}`, exact: true }),
      ).toBeVisible();
    });
  });
}
