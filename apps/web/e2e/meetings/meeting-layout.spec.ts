import type { MeetingSnapshot } from "@substrate/contracts/meetings";

import { inviteMember, isolateContext, test, visit, type Actor } from "../test-support/fixtures";
import { installMediaProbe, installSyntheticScreen, readMediaProbe } from "./media-probe";
import {
  captureMeetingScreen,
  enablePreview,
  expectMeetingControlsInView,
  meetingChannel,
  meetingThemes,
  setMeetingTheme,
} from "./test-support";
import { expect } from "@playwright/test";

test.use({
  channel: "chromium",
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  },
});

for (const theme of meetingThemes) {
  test(`three-person mixed-camera meeting fits a short renderer (${theme})`, async ({
    account,
    actors,
    client,
  }) => {
    test.setTimeout(120_000);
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
    const guests = [await client(actors.member), await client(third)];
    for (const user of [host, ...guests]) {
      isolateContext(user.page);
      await user.page.context().grantPermissions(["camera", "microphone"]);
      await setMeetingTheme(user.page, theme);
      await installMediaProbe(user.page);
      if (user === host) await installSyntheticScreen(user.page);
      await visit(user, channel.id);
    }
    await host.page.getByRole("button", { name: "Start call", exact: true }).click();
    await enablePreview(host.page);
    await host.page
      .getByRole("button", { name: "Join meeting", exact: true })
      .filter({ hasText: /^Join meeting$/ })
      .click();
    for (const guest of guests) {
      await guest.page
        .getByRole("group", { name: "Conversation call", exact: true })
        .getByRole("button", { name: "Join call", exact: true })
        .click();
      await expect(
        guest.page.getByRole("heading", { name: "Ready to join?", exact: true }),
      ).toBeVisible();
      await guest.page
        .getByRole("button", { name: "Join meeting", exact: true })
        .filter({ hasText: /^Join meeting$/ })
        .click();
      await expect
        .poll(async () => (await readMediaProbe(guest.page)).inboundVideoFrames, {
          message: "Camera-off participants still receive the host's real video",
          timeout: 45_000,
        })
        .toBeGreaterThan(0);
    }
    const room = host.page.getByRole("region", { name: `Meeting in ${channel.name}`, exact: true });
    await expect(room.getByRole("button", { name: "Participants, 3", exact: true })).toBeVisible();
    await host.page.setViewportSize({ width: 1280, height: 640 });
    await room.getByRole("button", { name: "Meeting chat", exact: true }).click();
    await expectMeetingControlsInView(room);
    await expect(
      room.getByRole("button", { name: `Focus ${longName}`, exact: true }),
    ).toBeVisible();
    await captureMeetingScreen(
      host.page,
      theme,
      "three-person-long-name-mixed-camera-short-synthetic-media",
    );
    await room.getByRole("button", { name: `Focus ${longName}`, exact: true }).click();
    await expect(room.getByRole("button", { name: "Show everyone", exact: true })).toBeVisible();
    await expectMeetingControlsInView(room);
    await captureMeetingScreen(host.page, theme, "focused-participant-short-synthetic-media");
    await room.getByRole("button", { name: "Show everyone", exact: true }).click();
    await room.getByRole("button", { name: "Leave", exact: true }).click();
    const leave = host.page.getByRole("dialog", { name: "Leave meeting?", exact: true });
    await expect(leave.getByRole("button", { name: "Leave meeting", exact: true })).toBeVisible();
    await captureMeetingScreen(host.page, theme, "leave-confirm-synthetic-media");
    await leave.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(room.getByRole("button", { name: "Participants, 3", exact: true })).toBeVisible();
    await room.getByRole("button", { name: "Participants, 3", exact: true }).click();
    await expectMeetingControlsInView(room);
    await captureMeetingScreen(host.page, theme, "three-person-people-short-synthetic-media");
    await room.getByRole("button", { name: `Remove ${actors.member.name}`, exact: true }).click();
    const remove = host.page.getByRole("dialog", {
      name: `Remove ${actors.member.name}?`,
      exact: true,
    });
    await expect(
      remove.getByRole("button", { name: "Remove participant", exact: true }),
    ).toBeVisible();
    await captureMeetingScreen(host.page, theme, "remove-participant-confirm-synthetic-media");
    await remove.getByRole("button", { name: "Cancel", exact: true }).click();
    await room.getByRole("button", { name: "Share screen", exact: true }).click();
    await expect(room.getByText(/^You (is|are) sharing$/)).toBeVisible();
    await room.getByRole("button", { name: "Minimize meeting", exact: true }).click();
    const compact = host.page.getByRole("region", { name: "Ongoing meeting", exact: true });
    await expect(compact.getByRole("button", { name: "Stop sharing", exact: true })).toBeVisible();
    await expect(
      compact.getByRole("button", { name: "Turn camera off", exact: true }),
    ).toBeVisible();
    await captureMeetingScreen(host.page, theme, "compact-camera-and-sharing-synthetic-media");
    await compact.getByRole("button", { name: "Turn camera off", exact: true }).click();
    await expect(
      compact.getByRole("button", { name: "Turn camera on", exact: true }),
    ).toBeVisible();
    await captureMeetingScreen(host.page, theme, "compact-camera-off-sharing-synthetic-media");
    await compact.getByRole("button", { name: "Stop sharing", exact: true }).click();
    await expect(compact.getByRole("button", { name: "Stop sharing", exact: true })).toHaveCount(0);
    await compact.getByRole("button", { name: "Return", exact: true }).click();
    await expect(room.getByText(/^You (is|are) sharing$/)).toHaveCount(0);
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
    const removedPage = guests[1]!.page;
    await expect(
      removedPage.getByText("You were removed from this meeting", { exact: true }),
    ).toBeVisible();
    await expect(removedPage.getByRole("button", { name: "Reconnect", exact: true })).toHaveCount(
      0,
    );
    await expect(
      removedPage.getByRole("region", { name: `Meeting in ${channel.name}`, exact: true }),
    ).toHaveCount(0);
    await expect(removedPage.locator("video")).toHaveCount(0);
    await captureMeetingScreen(removedPage, theme, "channel-access-revoked");
    await room.getByRole("button", { name: "End meeting for everyone", exact: true }).click();
    await captureMeetingScreen(host.page, theme, "end-everyone-confirm-synthetic-media");
    await host.page
      .getByRole("dialog")
      .getByRole("button", { name: "End meeting", exact: true })
      .click();
    await expect(
      guests[0]!.page.getByText("This meeting has ended", { exact: true }),
    ).toBeVisible();
  });
}
