import { post, test, visit } from "../test-support/fixtures";
import {
  captureMeetingScreen,
  meetingChannel,
  reviewThemes,
  setMeetingTheme,
} from "./test-support";
import { expect } from "@playwright/test";

for (const theme of reviewThemes("dark")) {
  test(`a partner member added to a shared channel can start its calls (${theme})`, async ({
    account,
    actors,
    client,
  }) => {
    test.setTimeout(90_000);
    const connection = await post<{ id: string }>(account, "connections/invite", {
      email: actors.sender.email,
    });
    const accepted = await actors.sender.request.post("/api/v1/messaging/sharing/accept", {
      data: { invitationId: connection.id, organizationId: actors.sender.organizationId },
    });
    expect(accepted.ok(), await accepted.text()).toBe(true);
    const channel = await meetingChannel(account, [], "Partner planning");
    const host = await client(account);
    const member = await client(actors.member);
    for (const user of [host, member]) await setMeetingTheme(user.page, theme);
    await visit(host, channel.id);
    await host.page.getByRole("button", { name: "Conversation actions", exact: true }).click();
    await host.page.getByRole("menuitem", { name: "Share with organization", exact: true }).click();
    const sharing = host.page.getByRole("dialog", { name: `Share ${channel.name}`, exact: true });
    await sharing.getByRole("combobox", { name: "Organization", exact: true }).click();
    await host.page
      .getByRole("option", { name: actors.sender.organizationName, exact: true })
      .click();
    await captureMeetingScreen(host.page, theme, "share-with-connected-organization");
    await sharing.getByRole("button", { name: "Share", exact: true }).click();
    await expect(sharing.getByRole("button", { name: "Stop sharing", exact: true })).toBeVisible();
    const added = await account.request.post("/api/v1/messaging/members", {
      data: {
        organizationId: account.organizationId,
        conversationId: channel.id,
        emails: [actors.member.email],
      },
    });
    expect(added.ok(), await added.text()).toBe(true);
    await visit(member, channel.id);
    await expect(
      member.page.getByRole("textbox", { name: `Message ${channel.name}`, exact: true }),
    ).toBeVisible();
    await expect(
      member.page.getByRole("button", { name: "Start video call", exact: true }),
    ).toBeEnabled();
    await captureMeetingScreen(member.page, theme, "invited-member-channel-entry");
  });
}
