import { isolateContext, post, test, visit } from "../test-support/fixtures";
import { installMediaProbe, readMediaProbe } from "./media-probe";
import {
  captureMeetingScreen,
  enablePreview,
  meetingChannel,
  openMeetingWindow,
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
  test(`the meeting window keeps one call through workspace navigation, Return to call reuses it, and Leave frees the workspace (${theme})`, async ({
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
    await post(account, "tasks/mutations", {
      organizationId: account.organizationId,
      action: "createTask",
      projectEntityId: project.id,
      title: "Review onboarding flow",
    });
    const channel = await meetingChannel(account, [actors.member], "Design sync");
    const other = await meetingChannel(account, [], "Launch prep");
    const host = await client(account);
    const page = host.page;
    let joins = 0;
    page.context().on("request", (request) => {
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
    const meeting = await openMeetingWindow(
      page,
      page.getByRole("button", { name: "Start video call", exact: true }),
    );
    await meeting.getByRole("button", { name: "Device settings", exact: true }).click();
    const settings = meeting.getByRole("dialog", { name: "Device settings", exact: true });
    await settings.getByRole("slider", { name: "Ring volume", exact: true }).focus();
    await meeting.keyboard.press("Home");
    await meeting.keyboard.press("ArrowRight");
    await expect(settings.getByText("Ring volume · 5%", { exact: true })).toBeVisible();
    await settings.getByRole("button", { name: "Test ring", exact: true }).click();
    await settings.getByRole("button", { name: "Done", exact: true }).click();
    await meeting.getByRole("button", { name: "Device settings", exact: true }).click();
    await expect(settings.getByText("Ring volume · 5%", { exact: true })).toBeVisible();
    await captureMeetingScreen(meeting, theme, "ring-settings");
    await settings.getByRole("button", { name: "Done", exact: true }).click();
    await enablePreview(meeting);
    await meeting
      .getByRole("button", { name: "Join meeting", exact: true })
      .filter({ hasText: /^Join meeting$/ })
      .click();
    const room = meeting.getByRole("region", { name: "Meeting in Design sync", exact: true });
    await expect(room).toBeVisible();
    const guest = await client(actors.member);
    isolateContext(guest.page);
    await guest.page.context().grantPermissions(["camera", "microphone"]);
    await visit(guest, channel.id);
    const guestMeeting = await openMeetingWindow(
      guest.page,
      guest.page
        .getByRole("group", { name: "Conversation call", exact: true })
        .getByRole("button", { name: "Join call", exact: true }),
    );
    await enablePreview(guestMeeting);
    await guestMeeting
      .getByRole("button", { name: "Join meeting", exact: true })
      .filter({ hasText: /^Join meeting$/ })
      .click();
    await expect(room.getByRole("button", { name: "Participants, 2", exact: true })).toBeVisible();
    await expect
      .poll(async () => (await readMediaProbe(meeting)).inboundVideoFrames, {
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
    await captureMeetingScreen(meeting, theme, "meeting-window-synthetic-media");
    const before = await readMediaProbe(meeting);

    await page
      .getByRole("navigation", { name: "Apps", exact: true })
      .getByRole("link", { name: "Tasks", exact: true })
      .click();
    await expect(page).toHaveURL(/\/tasks/);
    await expect(page.getByText("Review onboarding flow", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("region", { name: /^(Meeting in |Ongoing meeting)/ }),
      "The workspace shows no meeting surface; the meeting window owns the call",
    ).toHaveCount(0);
    await captureMeetingScreen(page, theme, "working-in-tasks-during-call");
    const remoteVideo = room.getByLabel("Participant video", { exact: true });
    const frameTime = await remoteVideo.evaluate((video: HTMLVideoElement) => video.currentTime);
    await expect
      .poll(() => remoteVideo.evaluate((video: HTMLVideoElement) => video.currentTime))
      .toBeGreaterThan(frameTime);
    expect((await readMediaProbe(meeting)).peers).toBe(before.peers);
    expect(await cameraTrack.evaluate((track) => track.readyState)).toBe("live");

    await visit(host, channel.id);
    const pages = page.context().pages().length;
    await page
      .getByRole("group", { name: "Conversation call", exact: true })
      .getByRole("button", { name: "Return to call", exact: true })
      .click();
    expect(page.context().pages(), "Return to call opens no second window").toHaveLength(pages);
    expect(meeting.isClosed()).toBe(false);
    await expect(room).toBeVisible();
    expect(joins).toBe(1);

    await visit(host, other.id);
    await expect(
      page.getByRole("group", { name: "Conversation call", exact: true }).getByRole("button", {
        name: "Leave your current meeting before joining another",
        exact: true,
      }),
    ).toBeDisabled();

    await Promise.all([
      meeting.waitForEvent("close"),
      room.getByRole("button", { name: "Leave", exact: true }).click(),
    ]);
    const guestRoom = guestMeeting.getByRole("region", {
      name: "Meeting in Design sync",
      exact: true,
    });
    await expect(
      guestRoom.getByRole("button", { name: "Participants, 1", exact: true }),
      "Leave reaches the server even though it closes the meeting window",
    ).toBeVisible();
    await expect(
      page
        .getByRole("group", { name: "Conversation call", exact: true })
        .getByRole("button", { name: "Start video call", exact: true }),
    ).toBeEnabled();
    await Promise.all([
      guestMeeting.waitForEvent("close"),
      guestRoom.getByRole("button", { name: "Leave", exact: true }).click(),
    ]);
  });
}
