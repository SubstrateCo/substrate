import type { MeetingJoinResult } from "@substrate/contracts/meetings";
import type { ServiceResult } from "@substrate/contracts/result";

import { post, test, visit } from "../test-support/fixtures";
import {
  captureMeetingScreen as capture,
  meetingChannel,
  openMeetingWindow,
  reviewThemes,
  type MeetingTheme,
  setMeetingTheme,
} from "./test-support";
import { expect, type Page } from "@playwright/test";

test.use({ channel: "chromium" });

async function captureMeetingScreen(page: Page, theme: MeetingTheme, state: string) {
  await page.mouse.move(1, 1);
  await capture(page, theme, state);
}

async function joinFromPreview(page: Page) {
  await expect(page.getByRole("heading", { name: "Ready to join?", exact: true })).toBeVisible();
  const [response] = await Promise.all([
    page.waitForResponse(
      (result) => result.url().endsWith("/meetings/join") && result.request().method() === "POST",
    ),
    page.getByRole("button", { name: "Join meeting", exact: true }).click(),
  ]);
  const result: ServiceResult<MeetingJoinResult> = await response.json();
  expect(result.success, "The call starts through the real server").toBe(true);
  if (!result.success) throw new Error(result.error.message);
  expect(
    result.data.snapshot.call?.threadId,
    "Every call has a persistent chat thread",
  ).toBeTruthy();
  return result.data;
}

async function endCall(meeting: Page, participantCount = 1) {
  const room = meeting.getByRole("region", { name: /^Meeting in / });
  await room
    .getByRole("button", { name: `Participants, ${participantCount}`, exact: true })
    .click();
  await room.getByRole("button", { name: "End meeting for everyone", exact: true }).click();
  await meeting
    .getByRole("dialog")
    .getByRole("button", { name: "End meeting", exact: true })
    .click();
  // The workspace keeps the meeting open until its window closes.
  await Promise.all([
    meeting.waitForEvent("close"),
    meeting.getByRole("button", { name: "Close window", exact: true }).click(),
  ]);
}

for (const theme of reviewThemes("dark")) {
  test(`channel, thread and DM calls: the header starts a call with persistent thread chat and a live message, a thread call reuses its messages, and a DM call rings the other person into the same thread (${theme})`, async ({
    actors,
    client,
  }) => {
    test.setTimeout(90_000);
    const channel = await meetingChannel(actors.sender, [actors.member], "Product planning");
    await post(actors.sender, "messaging/messages", {
      conversationId: channel.id,
      body: "Let’s review the onboarding flow together.",
    });
    const host = await client(actors.sender);
    const reader = await client(actors.member);
    for (const user of [host, reader]) await setMeetingTheme(user.page, theme);
    await visit(reader, channel.id);
    await visit(host, channel.id);
    const start = host.page.getByRole("button", { name: "Start call", exact: true });
    await expect(start).toBeEnabled();
    const bounds = await start.boundingBox();
    expect(bounds?.y, "Start call is in the conversation header").toBeLessThan(180);
    await captureMeetingScreen(host.page, theme, "conversation-header-start-call");
    const hostMeeting = await openMeetingWindow(host.page, start);
    const incomingPreview = reader.page.waitForEvent("popup");
    const joined = await joinFromPreview(hostMeeting);
    const preview = await incomingPreview;
    await expect(
      reader.page
        .getByRole("group", { name: "Conversation call", exact: true })
        .getByRole("button", { name: "Return to call", exact: true }),
    ).toBeEnabled();
    await preview.getByRole("button", { name: "Cancel", exact: true }).click();
    await reader.page
      .getByRole("region", { name: "Incoming meeting call", exact: true })
      .getByRole("button", { name: "Decline", exact: true })
      .click();
    const call = joined.snapshot.call!;
    expect(call.scopeThreadId).toBeFalsy();

    const row = reader.page.getByRole("article").filter({
      has: reader.page.getByRole("region", { name: "Call", exact: true }),
    });
    await expect(row.getByRole("button", { name: "Join call", exact: true })).toBeEnabled();
    await expect(
      reader.page
        .getByRole("group", { name: "Conversation call", exact: true })
        .getByRole("button", { name: "Join call", exact: true }),
    ).toBeEnabled();
    await expect(
      reader.page.getByRole("region", { name: "Incoming meeting call", exact: true }),
    ).toHaveCount(0);
    await captureMeetingScreen(reader.page, theme, "conversation-live-call-message");
    await reader.page.setViewportSize({ width: 430, height: 900 });
    await expect(row.getByRole("button", { name: "Join call", exact: true })).toBeInViewport();
    await captureMeetingScreen(reader.page, theme, "narrow-live-call-message");
    await reader.page.setViewportSize({ width: 1440, height: 900 });

    const chat = hostMeeting.getByRole("complementary", { name: "Meeting chat", exact: true });
    const reply = chat.getByRole("textbox", { name: "Reply in thread", exact: true });
    await reply.fill("Keep the first step short. I’ll update the prototype.");
    await reply.press("Enter");
    await expect(
      chat.getByText("Keep the first step short. I’ll update the prototype.", { exact: true }),
    ).toBeVisible();
    await captureMeetingScreen(hostMeeting, theme, "call-thread-chat");
    await row.hover();
    await row.getByRole("button", { name: "Reply in thread", exact: true }).click();
    const thread = reader.page.getByRole("complementary", { name: "Thread", exact: true });
    await expect(
      thread.getByRole("button", { name: "Join call", exact: true }).first(),
    ).toBeEnabled();
    await expect(thread.getByRole("button", { name: "Start call", exact: true })).toHaveCount(0);
    await expect(
      thread.getByText("Keep the first step short. I’ll update the prototype.", { exact: true }),
    ).toBeVisible();
    await thread
      .getByRole("textbox", { name: "Reply in thread", exact: true })
      .fill("Agreed. Let’s keep the advanced settings optional.");
    await thread.getByRole("textbox", { name: "Reply in thread", exact: true }).press("Enter");
    await expect(
      chat.getByText("Agreed. Let’s keep the advanced settings optional.", { exact: true }),
    ).toBeVisible();
    await captureMeetingScreen(reader.page, theme, "live-call-message-and-thread");

    await endCall(hostMeeting);
    await thread.getByRole("button", { name: "Close thread", exact: true }).click();
    await expect(row.getByText("Call ended", { exact: true })).toBeVisible();
    await expect(row.getByRole("button", { name: "Join call", exact: true })).toHaveCount(0);
    await captureMeetingScreen(reader.page, theme, "conversation-ended-call-message");
    await row.hover();
    await row.getByRole("button", { name: "Reply in thread", exact: true }).click();
    await expect(
      thread.getByText("Keep the first step short. I’ll update the prototype.", { exact: true }),
    ).toBeVisible();
    await reader.page.reload();
    await expect(
      thread.getByText("Agreed. Let’s keep the advanced settings optional.", { exact: true }),
    ).toBeVisible();

    await test.step("starting inside a thread reuses its messages", async () => {
      const channel = await meetingChannel(actors.sender, [actors.member], "Design decisions");
      const root = await post<{ id: string }>(actors.sender, "messaging/messages", {
        conversationId: channel.id,
        body: "Which onboarding layout should we use?",
      });
      await post(actors.member, "messaging/messages", {
        conversationId: channel.id,
        threadId: root.id,
        body: "I prefer the two-column layout.",
      });
      await visit(host, channel.id, "/messages", { messageId: root.id });
      const thread = host.page.getByRole("complementary", { name: "Thread", exact: true });
      const meeting = await openMeetingWindow(
        host.page,
        thread.getByRole("button", { name: "Start call", exact: true }),
      );
      const incomingPreview = reader.page.waitForEvent("popup");
      const joined = await joinFromPreview(meeting);
      const preview = await incomingPreview;
      await preview.getByRole("button", { name: "Cancel", exact: true }).click();
      expect(joined.snapshot.call?.threadId).toBe(root.id);
      expect(joined.snapshot.call?.scopeThreadId).toBe(root.id);
      const chat = meeting.getByRole("complementary", { name: "Meeting chat", exact: true });
      await expect(
        chat.getByText("I prefer the two-column layout.", { exact: true }),
      ).toBeVisible();
      await captureMeetingScreen(meeting, theme, "existing-thread-call");
      await endCall(meeting);
    });

    await test.step("DM calls notify the other person and open the same thread", async () => {
      const dm = await post<{ id: string }>(actors.sender, "messaging/conversations", {
        kind: "dm",
        emails: [actors.member.email],
      });
      const recipient = reader;
      await visit(recipient, dm.id);
      await visit(host, dm.id);
      const hostMeeting = await openMeetingWindow(
        host.page,
        host.page.getByRole("button", { name: "Start call", exact: true }),
      );
      const started = await joinFromPreview(hostMeeting);
      const incoming = recipient.page.getByRole("region", {
        name: "Incoming meeting call",
        exact: true,
      });
      await expect(
        incoming.getByText(`${actors.sender.name} is calling`, { exact: true }),
      ).toBeVisible();
      await captureMeetingScreen(recipient.page, theme, "dm-incoming-call");
      const recipientMeeting = await openMeetingWindow(
        recipient.page,
        incoming.getByRole("button", { name: "Review and join", exact: true }),
      );
      const accepted = await joinFromPreview(recipientMeeting);
      expect(accepted.snapshot.call?.id).toBe(started.snapshot.call?.id);
      expect(accepted.snapshot.call?.threadId).toBe(started.snapshot.call?.threadId);
      await endCall(hostMeeting, 2);
    });
  });
}
