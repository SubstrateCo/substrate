import type { MeetingSnapshot } from "@substrate/contracts/meetings";

import { isolateContext, test, visit } from "../test-support/fixtures";
import { installMediaProbe, readMediaProbe } from "./media-probe";
import { enablePreview, meetingChannel, openMeetingWindow } from "./test-support";
import { expect } from "@playwright/test";

test("solo video sends no RTP and revocation removes live video from the guest window", async ({
  actors,
  client,
}) => {
  test.setTimeout(90_000);
  const channel = await meetingChannel(actors.sender, [actors.member]);
  const host = await client(actors.sender);
  const guest = await client(actors.member);
  for (const user of [host, guest]) {
    isolateContext(user.page);
    await user.page.context().grantPermissions(["camera", "microphone"]);
    await installMediaProbe(user.page);
  }
  await visit(host, channel.id);
  const meeting = await openMeetingWindow(
    host.page,
    host.page.getByRole("button", { name: "Start video call", exact: true }),
  );
  await enablePreview(meeting);
  await meeting.getByRole("button", { name: "Join meeting", exact: true }).click();
  await expect(meeting.getByText("Waiting for someone to join", { exact: true })).toBeVisible();
  const camera = meeting.getByLabel("Your camera preview", { exact: true });
  const frame = await camera.evaluate((video: HTMLVideoElement) => video.currentTime);
  await expect
    .poll(() => camera.evaluate((video: HTMLVideoElement) => video.currentTime))
    .toBeGreaterThan(frame);
  await meeting.waitForResponse(
    (response) => response.url().endsWith("/meetings/heartbeat") && response.ok(),
    { timeout: 10_000 },
  );
  expect((await readMediaProbe(meeting)).outboundPackets).toBe(0);

  await visit(guest, channel.id);
  const guestMeeting = await openMeetingWindow(
    guest.page,
    guest.page
      .getByRole("group", { name: "Conversation call", exact: true })
      .getByRole("button", { name: "Join call", exact: true }),
  );
  await guestMeeting.getByRole("button", { name: "Join meeting", exact: true }).click();
  await expect
    .poll(async () => (await readMediaProbe(guestMeeting)).inboundVideoFrames, { timeout: 45_000 })
    .toBeGreaterThan(0);
  const response = await actors.sender.request.get("/api/v1/meetings/snapshot", {
    params: { organizationId: actors.sender.organizationId, conversationId: channel.id },
  });
  const { data: snapshot }: { data: MeetingSnapshot } = await response.json();
  const participant = snapshot.call?.participants.find(
    (person) => person.displayName === actors.member.name,
  );
  expect(participant).toBeDefined();
  const revoked = await actors.sender.request.post("/api/v1/messaging/members/remove", {
    data: {
      organizationId: actors.sender.organizationId,
      conversationId: channel.id,
      actorId: participant!.actorId,
    },
  });
  expect(revoked.ok(), await revoked.text()).toBe(true);
  await expect(
    guestMeeting.getByText("You were removed from this meeting", { exact: true }),
  ).toBeVisible();
  await expect(guestMeeting.getByRole("button", { name: "Reconnect", exact: true })).toHaveCount(0);
  await expect(guestMeeting.getByRole("region", { name: /^Meeting in / })).toHaveCount(0);
  await expect(guestMeeting.locator("video")).toHaveCount(0);
});
