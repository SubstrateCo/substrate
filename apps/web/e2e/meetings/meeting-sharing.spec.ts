import { post, test, visit } from "../test-support/fixtures";
import {
  captureMeetingScreen,
  meetingChannel,
  reviewThemes,
  setMeetingTheme,
} from "./test-support";
import { expect, type Page } from "@playwright/test";

async function openSharing(page: Page) {
  await page.getByRole("button", { name: "Conversation actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "External collaboration", exact: true }).click();
}

async function acceptChannel(page: Page) {
  await page
    .getByRole("checkbox", {
      name: /I understand that participants can read the full conversation history/,
    })
    .check();
  await page.getByRole("button", { name: "Accept invitation", exact: true }).click();
  await expect(page).toHaveURL(
    (url) => url.pathname === "/setup/complete" || url.pathname === "/messages",
  );
}

for (const theme of reviewThemes("dark")) {
  test(`channel with calls invites a connected organization then its member (${theme})`, async ({
    account,
    actors,
    client,
  }) => {
    test.setTimeout(90_000);
    const connection = await post<{ id: string }>(account, "connections/invite", {
      email: actors.sender.email,
    });
    const accepted = await actors.sender.request.post("/api/v1/messaging/sharing/accept", {
      data: {
        invitationId: connection.id,
        organizationId: actors.sender.organizationId,
        shareHistory: true,
      },
    });
    expect(accepted.ok(), await accepted.text()).toBe(true);
    const channel = await meetingChannel(account, [], "Partner planning");
    const host = await client(account);
    const partner = await client(actors.sender);
    const member = await client(actors.member);
    for (const user of [host, partner, member]) await setMeetingTheme(user.page, theme);
    await visit(host, channel.id);
    await openSharing(host.page);
    await host.page.getByRole("combobox", { name: "Connected organization", exact: true }).click();
    await host.page
      .getByRole("option", { name: actors.sender.organizationName, exact: true })
      .click();
    const share = host.page.getByRole("button", { name: "Share channel", exact: true });
    await expect(share).toBeDisabled();
    await captureMeetingScreen(host.page, theme, "invite-connected-organization");
    await host.page
      .getByRole("checkbox", {
        name: /I understand participants can read all earlier channel messages/,
      })
      .check();
    await share.click();
    await visit(partner);
    await partner.page
      .getByRole("navigation", { name: "Sharing invitations", exact: true })
      .getByRole("link", { name: `Join ${channel.name}`, exact: true })
      .click();
    await expect(
      partner.page.getByRole("checkbox", {
        name: /I understand that participants can read the full conversation history/,
      }),
    ).toBeVisible();
    await captureMeetingScreen(partner.page, theme, "organization-invitation-review");
    await acceptChannel(partner.page);
    await visit(partner, channel.id);
    await expect(
      partner.page.getByRole("button", { name: "Start call", exact: true }),
    ).toBeEnabled();
    await openSharing(partner.page);
    await partner.page.getByRole("combobox", { name: "Organization member", exact: true }).click();
    await partner.page.getByRole("option", { name: actors.member.name, exact: true }).click();
    const invite = partner.page.getByRole("button", { name: "Invite member", exact: true });
    await expect(invite).toBeDisabled();
    await captureMeetingScreen(partner.page, theme, "invite-organization-member");
    await partner.page
      .getByRole("checkbox", {
        name: /I understand participants can read all earlier channel messages/,
      })
      .check();
    await invite.click();
    await visit(member);
    await member.page
      .getByRole("navigation", { name: "Sharing invitations", exact: true })
      .getByRole("link", { name: `Join ${channel.name}`, exact: true })
      .click();
    await expect(
      member.page.getByRole("checkbox", {
        name: /I understand that participants can read the full conversation history/,
      }),
    ).toBeVisible();
    await captureMeetingScreen(member.page, theme, "member-invitation-review");
    await acceptChannel(member.page);
    await visit(member, channel.id);
    await expect(
      member.page.getByRole("textbox", { name: `Message ${channel.name}`, exact: true }),
    ).toBeVisible();
    await expect(
      member.page.getByRole("button", { name: "Start call", exact: true }),
    ).toBeEnabled();
    await captureMeetingScreen(member.page, theme, "invited-member-channel-entry");
  });
}
