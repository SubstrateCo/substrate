import { test, visit } from "../test-support/fixtures";
import {
  captureMeetingScreen,
  meetingChannel,
  openMeetingWindow,
  reviewThemes,
  setMeetingTheme,
} from "./test-support";
import { expect, type Locator, type Page } from "@playwright/test";

test.use({
  channel: "chromium",
});

type SoundProbeWindow = Window & { __meetingNativeAudio?: AudioContext[] };

async function callAgain(page: Page, room: Locator, phase: string) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (result) =>
        new URL(result.url()).pathname === "/api/v1/meetings/rings/create" &&
        result.request().method() === "POST",
    ),
    room.getByRole("button", { name: "Call again", exact: true }).click(),
  ]);
  const result: ServiceResult<MeetingRing> = await response.json();
  await test.info().attach(`ring-create-${phase}`, {
    body: JSON.stringify(
      {
        method: "POST",
        path: "/api/v1/meetings/rings/create",
        status: response.status(),
        error: result.success
          ? undefined
          : { code: result.error.code, message: result.error.message },
      },
      null,
      2,
    ),
    contentType: "application/json",
  });
  expect(result.success, result.success ? "The real ring is admitted" : result.error.message).toBe(
    true,
  );
  expect(response.ok(), "The ring creation request succeeds").toBe(true);
}

for (const theme of reviewThemes("light")) {
  test(`a real incoming call stays actionable with suspended native audio and while busy (${theme})`, async ({
    actors,
    client,
  }) => {
    test.setTimeout(60_000);
    const channel = await meetingChannel(actors.sender, [actors.member], "Partner planning");
    const other = await meetingChannel(actors.member, [], "Design review");
    const caller = await client(actors.sender);
    const recipient = await client(actors.member);
    await recipient.page.addInitScript(() => {
      const contexts: AudioContext[] = [];
      Object.defineProperty(window, "__meetingNativeAudio", { value: contexts });
      const NativeAudio = window.AudioContext;
      window.AudioContext = class extends NativeAudio {
        constructor(...args: ConstructorParameters<typeof AudioContext>) {
          super(...args);
          contexts.push(this);
        }
      };
    });
    for (const user of [caller, recipient]) await setMeetingTheme(user.page, theme);
    await visit(recipient, channel.id);
    await visit(caller, channel.id);
    const callerMeeting = await openMeetingWindow(
      caller.page,
      caller.page.getByRole("button", { name: "Start video call", exact: true }),
    );
    const previewOpened = recipient.page.waitForEvent("popup");
    let recipientJoins = 0;
    recipient.page.context().on("request", (request) => {
      if (
        new URL(request.url()).pathname === "/api/v1/meetings/join" &&
        request.method() === "POST"
      )
        recipientJoins++;
    });
    await callerMeeting
      .getByRole("button", { name: "Join meeting", exact: true })
      .filter({ hasText: /^Join meeting$/ })
      .click();
    const preview = await previewOpened;
    await expect(preview.getByRole("button", { name: "Join meeting", exact: true })).toBeEnabled();
    await expect(
      preview.getByRole("button", { name: "Mute microphone", exact: true }),
    ).toBeVisible();
    await expect(
      preview.getByRole("button", { name: "Turn camera on", exact: true }),
    ).toBeVisible();
    expect(recipientJoins, "Opening an incoming preview does not join the call").toBe(0);
    const room = callerMeeting.getByRole("region", {
      name: "Meeting in Partner planning",
      exact: true,
    });
    // Starting the call rings the recipient; the caller takes no second step.
    await expect(room.getByText(`Calling ${actors.member.name}…`, { exact: true })).toBeVisible();
    const incoming = recipient.page.getByRole("region", {
      name: "Incoming meeting call",
      exact: true,
    });
    await expect(incoming.getByRole("button", { name: "Answer", exact: true })).toBeEnabled();
    const suspended = await recipient.page.evaluate(async () => {
      const soundWindow: SoundProbeWindow = window;
      const contexts =
        soundWindow.__meetingNativeAudio?.filter((context) => context.state !== "closed") ?? [];
      if (!contexts.length)
        throw new Error("The incoming call did not create a native AudioContext.");
      // Real browser output suspension. No React/controller state or audio methods are faked.
      await Promise.all(contexts.map((context) => context.suspend()));
      return contexts.map((context) => context.state);
    });
    await expect(
      recipient.page.getByText("Call sound is blocked. The incoming call is still shown above.", {
        exact: true,
      }),
    ).toBeVisible();
    await captureMeetingScreen(recipient.page, theme, "incoming-native-sound-suspended");
    await captureMeetingScreen(callerMeeting, theme, "outgoing-camera-off");
    await recipient.page.getByRole("button", { name: "Enable call sound", exact: true }).click();
    await expect(
      recipient.page.getByRole("button", { name: "Enable call sound", exact: true }),
    ).toHaveCount(0);
    const resumed = await recipient.page.evaluate(() => {
      const soundWindow: SoundProbeWindow = window;
      return (
        soundWindow.__meetingNativeAudio
          ?.filter((context) => context.state !== "closed")
          .map((context) => context.state) ?? []
      );
    });
    expect(resumed.length).toBeGreaterThan(0);
    expect(resumed.every((state) => state === "running")).toBe(true);
    await test.info().attach(`ring-native-audio-${theme}`, {
      body: JSON.stringify({ fault: "Native AudioContext.suspend()", suspended, resumed }, null, 2),
      contentType: "application/json",
    });
    await incoming.getByRole("button", { name: "Decline", exact: true }).click();
    await expect(incoming).toHaveCount(0);
    await expect(preview.getByRole("button", { name: "Close window", exact: true })).toBeVisible();
    await expect(room.getByText(`${actors.member.name} declined.`, { exact: true })).toBeVisible();
    await expect(room.getByRole("button", { name: "Call again", exact: true })).toBeVisible();
    await preview.close();

    await visit(recipient, other.id);
    const recipientMeeting = await openMeetingWindow(
      recipient.page,
      recipient.page.getByRole("button", { name: "Start video call", exact: true }),
    );
    await recipientMeeting
      .getByRole("button", { name: "Join meeting", exact: true })
      .filter({ hasText: /^Join meeting$/ })
      .click();
    const otherRoom = recipientMeeting.getByRole("region", {
      name: "Meeting in Design review",
      exact: true,
    });
    await expect(otherRoom).toBeVisible();
    await callAgain(callerMeeting, room, "busy");
    await expect(incoming.getByRole("button", { name: "Answer", exact: true })).toBeDisabled();
    await expect(incoming.getByRole("button", { name: "Decline", exact: true })).toBeEnabled();
    await captureMeetingScreen(recipient.page, theme, "incoming-while-busy");
    await incoming.getByRole("button", { name: "Decline", exact: true }).click();
    await expect(incoming).toHaveCount(0);
    await expect(otherRoom).toBeVisible();
    await Promise.all([
      recipientMeeting.waitForEvent("close"),
      otherRoom.getByRole("button", { name: "Leave", exact: true }).click(),
    ]);
    await room.getByRole("button", { name: "Participants, 1", exact: true }).click();
    await room.getByRole("button", { name: "End meeting for everyone", exact: true }).click();
    await callerMeeting
      .getByRole("dialog")
      .getByRole("button", { name: "End meeting", exact: true })
      .click();
  });
}
import { type MeetingRing } from "@substrate/contracts/meetings";
import type { ServiceResult } from "@substrate/contracts/result";
