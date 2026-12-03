import { test, visit } from "../test-support/fixtures";
import {
  captureMeetingScreen,
  meetingChannel,
  meetingThemes,
  setMeetingTheme,
} from "./test-support";
import { expect, type Locator, type Page } from "@playwright/test";

test.use({
  channel: "chromium",
});

type SoundProbeWindow = Window & { __meetingNativeAudio?: AudioContext[] };

async function callMembers(page: Page, room: Locator, phase: string) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (result) =>
        new URL(result.url()).pathname === "/api/v1/meetings/rings/create" &&
        result.request().method() === "POST",
    ),
    room.getByRole("button", { name: "Call channel members", exact: true }).click(),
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

for (const theme of meetingThemes) {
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
    await caller.page.getByRole("button", { name: "Start meeting", exact: true }).click();
    await caller.page
      .getByRole("button", { name: "Join meeting", exact: true })
      .filter({ hasText: /^Join meeting$/ })
      .click();
    const room = caller.page.getByRole("region", {
      name: "Meeting in Partner planning",
      exact: true,
    });
    await callMembers(caller.page, room, "initial");
    const incoming = recipient.page.getByRole("region", {
      name: "Incoming meeting call",
      exact: true,
    });
    await expect(
      incoming.getByRole("button", { name: "Review and join", exact: true }),
    ).toBeEnabled();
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
    expect(suspended.length).toBeGreaterThan(0);
    expect(suspended.every((state) => state === "suspended")).toBe(true);
    await expect(
      recipient.page.getByText("Call sound is blocked. The incoming call is still shown above.", {
        exact: true,
      }),
    ).toBeVisible();
    await captureMeetingScreen(recipient.page, theme, "incoming-native-sound-suspended");
    await captureMeetingScreen(caller.page, theme, "outgoing-camera-off");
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
    await expect(
      room.getByRole("button", { name: "Call channel members", exact: true }),
    ).toBeVisible();

    await visit(recipient, other.id);
    await recipient.page.getByRole("button", { name: "Start meeting", exact: true }).click();
    await recipient.page
      .getByRole("button", { name: "Join meeting", exact: true })
      .filter({ hasText: /^Join meeting$/ })
      .click();
    const otherRoom = recipient.page.getByRole("region", {
      name: "Meeting in Design review",
      exact: true,
    });
    await otherRoom.getByRole("button", { name: "Minimize meeting", exact: true }).click();
    const compact = recipient.page.getByRole("region", { name: "Ongoing meeting", exact: true });
    await expect(compact.getByText("Design review", { exact: true })).toBeVisible();
    await callMembers(caller.page, room, "busy");
    await expect(
      incoming.getByRole("button", { name: "Review and join", exact: true }),
    ).toBeDisabled();
    await expect(incoming.getByRole("button", { name: "Decline", exact: true })).toBeEnabled();
    await captureMeetingScreen(recipient.page, theme, "incoming-while-busy");
    await incoming.getByRole("button", { name: "Decline", exact: true }).click();
    await expect(incoming).toHaveCount(0);
    await expect(compact.getByText("Design review", { exact: true })).toBeVisible();
    await compact.getByRole("button", { name: "Leave meeting", exact: true }).click();
    await recipient.page
      .getByRole("dialog", { name: "Leave meeting?", exact: true })
      .getByRole("button", { name: "Leave meeting", exact: true })
      .click();
    await expect(compact).toHaveCount(0);
    await room.getByRole("button", { name: "Participants, 1", exact: true }).click();
    await room.getByRole("button", { name: "End meeting for everyone", exact: true }).click();
    await caller.page
      .getByRole("dialog")
      .getByRole("button", { name: "End meeting", exact: true })
      .click();
  });
}
import { type MeetingRing } from "@substrate/contracts/meeting-rings";
import type { ServiceResult } from "@substrate/contracts/result";
