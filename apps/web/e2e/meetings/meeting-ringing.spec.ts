import { test, visit } from "../test-support/fixtures";
import { meetingChannel, openMeetingWindow } from "./test-support";
import { expect } from "@playwright/test";

test.use({
  channel: "chromium",
  launchOptions: { args: ["--use-fake-device-for-media-stream"] },
});

type SoundProbeWindow = Window & { __meetingNativeAudio?: AudioContext[] };

test("an incoming call stays actionable with suspended native audio", async ({
  actors,
  client,
}) => {
  test.setTimeout(60_000);
  const channel = await meetingChannel(actors.sender, [actors.member], "Partner planning");
  const caller = await client(actors.sender);
  const recipient = await client(actors.member);
  for (const user of [caller, recipient])
    await user.page.context().grantPermissions(["microphone"]);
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
  await visit(recipient, channel.id);
  await visit(caller, channel.id);
  const callerMeeting = await openMeetingWindow(
    caller.page,
    caller.page.getByRole("button", { name: "Start video call", exact: true }),
  );
  const previewOpened = recipient.page.waitForEvent("popup");
  let recipientJoins = 0;
  recipient.page.context().on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/v1/meetings/join" && request.method() === "POST")
      recipientJoins++;
  });
  await callerMeeting
    .getByRole("button", { name: "Join meeting", exact: true })
    .filter({ hasText: /^Join meeting$/ })
    .click();
  const preview = await previewOpened;
  await expect(preview.getByRole("button", { name: "Join meeting", exact: true })).toBeEnabled();
  expect(recipientJoins, "Opening an incoming preview does not join the call").toBe(0);
  const incoming = recipient.page.getByRole("region", {
    name: "Incoming meeting call",
    exact: true,
  });
  await expect(incoming.getByRole("button", { name: "Answer", exact: true })).toBeEnabled();
  // Between ring pulses the app suspends idle audio itself. Interrupt an active pulse.
  const suspension = await recipient.page.waitForFunction(async () => {
    const soundWindow: SoundProbeWindow = window;
    const contexts =
      soundWindow.__meetingNativeAudio?.filter((context) => context.state === "running") ?? [];
    if (!contexts.length) return false;
    // Real browser output suspension. No React/controller state or audio methods are faked.
    await Promise.all(contexts.map((context) => context.suspend()));
    return contexts.map((context) => context.state);
  });
  const suspended = await suspension.jsonValue();
  await expect(
    recipient.page.getByText("Call sound is blocked. The incoming call is still shown above.", {
      exact: true,
    }),
  ).toBeVisible();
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
  await test.info().attach("ring-native-audio", {
    body: JSON.stringify({ fault: "Native AudioContext.suspend()", suspended, resumed }, null, 2),
    contentType: "application/json",
  });
  await incoming.getByRole("button", { name: "Decline", exact: true }).click();
  await expect(incoming).toHaveCount(0);
  await expect.poll(() => preview.isClosed()).toBe(true);
});
