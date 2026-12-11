import type { MeetingJoinResult, MeetingSnapshot } from "@substrate/contracts/meetings";

import { isolateContext, test, visit } from "../test-support/fixtures";
import {
  captureMeetingScreen,
  enablePreview,
  meetingChannel,
  openMeetingWindow,
  realMediaBrowserArgs,
  reviewThemes,
  setMeetingTheme,
} from "./test-support";
import { expect } from "@playwright/test";

test.use({ channel: "chromium", launchOptions: { args: realMediaBrowserArgs } });

for (const theme of reviewThemes("light")) {
  test(`late joins and resumed windows keep the original deadline and stop capture at expiry (${theme})`, async ({
    actors,
    client,
  }) => {
    test.setTimeout(90_000);
    const channel = await meetingChannel(actors.sender, [actors.member], "Design review");
    const host = await client(actors.sender);
    const guest = await client(actors.member);
    for (const user of [host, guest]) {
      isolateContext(user.page);
      await user.page.context().grantPermissions(["camera", "microphone"]);
      await setMeetingTheme(user.page, theme);
    }
    await visit(host, channel.id);
    await host.page.getByRole("button", { name: "Start a timed call", exact: true }).click();
    await captureMeetingScreen(host.page, theme, "timer-duration-menu");
    const meeting = await openMeetingWindow(
      host.page,
      host.page.getByRole("menuitem", { name: "5 minutes", exact: true }),
    );
    await enablePreview(meeting);
    const joinResponse = meeting.waitForResponse((response) =>
      response.url().endsWith("/meetings/join"),
    );
    await meeting.getByRole("button", { name: "Join meeting", exact: true }).click();
    const joinedResponse = await joinResponse;
    expect(joinedResponse.ok(), await joinedResponse.text()).toBe(true);
    const { data: joined }: { data: MeetingJoinResult } = await joinedResponse.json();
    const original = joined.snapshot.call!;
    expect(Date.parse(original.endsAt!) - Date.parse(original.startedAt)).toBe(300_000);
    await visit(guest, channel.id);
    const guestMeeting = await openMeetingWindow(
      guest.page,
      guest.page
        .getByRole("group", { name: "Conversation call", exact: true })
        .getByRole("button", { name: "Join call", exact: true }),
    );
    await enablePreview(guestMeeting);
    await guestMeeting.getByRole("button", { name: "Join meeting", exact: true }).click();
    await expect(
      meeting.getByRole("button", { name: "Participants, 2", exact: true }),
    ).toBeVisible();
    const windows = [meeting, guestMeeting];
    for (const page of windows)
      await expect
        .poll(
          () =>
            page
              .locator("video")
              .evaluateAll(
                (videos: HTMLVideoElement[]) =>
                  videos.filter((video) => video.videoWidth > 0 && video.currentTime > 0).length,
              ),
          {
            message: "Both cameras flow through the real SFU before testing shutdown",
            timeout: 45_000,
          },
        )
        .toBeGreaterThanOrEqual(2);
    const captures = await Promise.all(
      windows.map(async (page) => {
        await expect(page.locator('video[aria-label="Your camera preview"]')).toBeVisible();
        return page.evaluateHandle(() =>
          [
            ...document.querySelectorAll<HTMLVideoElement>(
              'video[aria-label="Your camera preview"]',
            ),
          ].flatMap((video) =>
            video.srcObject instanceof MediaStream ? video.srcObject.getTracks() : [],
          ),
        );
      }),
    );
    const response = await actors.member.request.get("/api/v1/meetings/snapshot", {
      params: { organizationId: actors.member.organizationId, conversationId: channel.id },
    });
    const { data: snapshot }: { data: MeetingSnapshot } = await response.json();
    expect(snapshot.call?.endsAt).toBe(original.endsAt);
    await captureMeetingScreen(meeting, theme, "timer-in-progress");

    // A non-host tops up the shared timer. Neither window may stop at the old deadline.
    await guestMeeting.getByRole("button", { name: "Add time", exact: true }).click();
    const extensionResponse = guestMeeting.waitForResponse((response) =>
      response.url().endsWith("/meetings/extend"),
    );
    await guestMeeting.getByRole("menuitem", { name: "1 minute", exact: true }).click();
    const extension = await extensionResponse;
    expect(extension.ok(), await extension.text()).toBe(true);
    const { data: extended }: { data: MeetingSnapshot } = await extension.json();
    const newDeadline = extended.call!.endsAt!;
    expect(Date.parse(newDeadline)).toBe(Date.parse(original.endsAt!) + 60_000);
    for (const page of windows) {
      await expect(page.getByLabel("Meeting timer", { exact: true })).toContainText("5m");
      await page.clock.setFixedTime(new Date(Date.parse(original.endsAt!) + 1));
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(
        page.getByRole("group", { name: "Meeting controls", exact: true }),
      ).toBeVisible();
    }

    // Advance only the renderer's wall clock. Backend, media, and network timers stay real.
    // This simulates a window resuming near its existing deadline without a five-minute sleep.
    for (const page of windows)
      await page.clock.setFixedTime(new Date(Date.parse(newDeadline) - 55_000));
    await expect(meeting.getByLabel("Meeting timer", { exact: true })).toContainText("Ends in");
    await expect(guestMeeting.getByLabel("Meeting timer", { exact: true })).toContainText(
      "Ends in",
    );
    await captureMeetingScreen(meeting, theme, "timer-header-warning");
    for (const page of windows) {
      await page.clock.setFixedTime(new Date(Date.parse(newDeadline) + 1));
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(
        page.getByText("Time’s up. This meeting has ended.", { exact: true }),
      ).toBeVisible();
    }
    for (const capture of captures) {
      await expect
        .poll(() =>
          capture.evaluate(
            (tracks) => tracks.length > 0 && tracks.every((track) => track.readyState === "ended"),
          ),
        )
        .toBe(true);
      await capture.dispose();
    }
    await captureMeetingScreen(meeting, theme, "timer-ended");
    await expect
      .poll(async () => {
        const ended = await actors.sender.request.get("/api/v1/meetings/snapshot", {
          params: { organizationId: actors.sender.organizationId, conversationId: channel.id },
        });
        const { data }: { data: MeetingSnapshot } = await ended.json();
        return data.call;
      })
      .toBeNull();
  });
}
