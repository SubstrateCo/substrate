import { isolateContext, test, visit } from "../test-support/fixtures";
import { meetingChannel, openMeetingWindow, realMediaBrowserArgs } from "./test-support";
import { expect, type Page } from "@playwright/test";

type CaptureWindow = Window & { __previewTracks?: MediaStreamTrack[] };

async function liveTracks(page: Page) {
  return page.evaluate(() => {
    const probe: CaptureWindow = window;
    return probe.__previewTracks?.filter((track) => track.readyState === "live").length ?? 0;
  });
}

async function probeCapture(page: Page) {
  isolateContext(page);
  await page.context().grantPermissions(["microphone"]);
  await page.context().addInitScript(() => {
    const tracks: MediaStreamTrack[] = [];
    const probe: CaptureWindow = window;
    probe.__previewTracks = tracks;
    const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await capture(constraints);
      tracks.push(...stream.getTracks());
      return stream;
    };
  });
}

test.use({ channel: "chromium", launchOptions: { args: realMediaBrowserArgs } });

for (const dismissal of ["decline", "expiry", "withdrawal"] as const) {
  test(`${dismissal} closes the unanswered automatic preview window`, async ({
    actors,
    client,
  }) => {
    test.setTimeout(60_000);
    const channel = await meetingChannel(actors.sender, [actors.member]);
    const caller = await client(actors.sender);
    const recipient = await client(actors.member);
    for (const user of [caller, recipient]) isolateContext(user.page);
    await probeCapture(recipient.page);
    await visit(recipient, channel.id);
    if (dismissal === "expiry") await recipient.page.clock.install();
    await visit(caller, channel.id);
    const host = await openMeetingWindow(
      caller.page,
      caller.page.getByRole("button", { name: "Start video call", exact: true }),
    );
    await expect(host.getByRole("button", { name: "Join meeting", exact: true })).toBeEnabled();
    const opened = recipient.page.waitForEvent("popup", { timeout: 15_000 });
    await host.getByRole("button", { name: "Join meeting", exact: true }).click();
    const preview = await opened;
    await expect.poll(() => liveTracks(preview)).toBe(1);
    const incoming = recipient.page.getByRole("region", {
      name: "Incoming meeting call",
      exact: true,
    });
    await expect(incoming).toBeVisible();
    if (dismissal === "decline")
      await incoming.getByRole("button", { name: "Decline", exact: true }).click();
    else if (dismissal === "expiry") {
      await preview.clock.fastForward(31_000);
    } else {
      await host.getByRole("button", { name: "Participants, 1", exact: true }).click();
      await host.getByRole("button", { name: "End meeting for everyone", exact: true }).click();
      await host
        .getByRole("dialog")
        .getByRole("button", { name: "End meeting", exact: true })
        .click();
    }
    await expect.poll(() => preview.isClosed()).toBe(true);
    await expect(
      recipient.page
        .getByRole("group", { name: "Conversation call", exact: true })
        .getByRole("button", { name: "Return to call", exact: true }),
    ).toHaveCount(0);
  });
}

test("ring removal while an answer is in flight cannot release the answered call", async ({
  actors,
  client,
}) => {
  test.setTimeout(60_000);
  const channel = await meetingChannel(actors.sender, [actors.member]);
  const caller = await client(actors.sender);
  const recipient = await client(actors.member);
  isolateContext(caller.page);
  await probeCapture(recipient.page);
  await recipient.page.clock.install();
  await visit(recipient, channel.id);
  await visit(caller, channel.id);
  const host = await openMeetingWindow(
    caller.page,
    caller.page.getByRole("button", { name: "Start video call", exact: true }),
  );
  await expect(host.getByRole("button", { name: "Join meeting", exact: true })).toBeEnabled();
  const opened = recipient.page.waitForEvent("popup", { timeout: 15_000 });
  await host.getByRole("button", { name: "Join meeting", exact: true }).click();
  const preview = await opened;
  await expect.poll(() => liveTracks(preview)).toBe(1);
  const release = Promise.withResolvers<void>();
  await preview.route("**/api/v1/meetings/join", async (route) => {
    const response = await route.fetch();
    await release.promise;
    await route.fulfill({ response });
  });
  try {
    const incoming = recipient.page.getByRole("region", {
      name: "Incoming meeting call",
      exact: true,
    });
    await incoming.getByRole("button", { name: "Answer", exact: true }).click();
    await expect(incoming).toHaveCount(0);
    await expect(preview.getByRole("button", { name: "Join meeting", exact: true })).toBeDisabled();
    expect(await liveTracks(preview)).toBe(1);
    release.resolve();
    await expect(
      preview.getByRole("button", { name: "Participants, 2", exact: true }),
    ).toBeVisible();
    expect(await liveTracks(preview)).toBe(1);
    await host.getByRole("button", { name: "End meeting for everyone", exact: true }).click();
    await host
      .getByRole("dialog")
      .getByRole("button", { name: "End meeting", exact: true })
      .click();
    await expect.poll(() => liveTracks(preview)).toBe(0);
    await expect(preview.getByRole("button", { name: "Close window", exact: true })).toBeVisible();
    let endedReads = 0;
    preview.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/v1/meetings/snapshot") endedReads++;
    });
    await preview.clock.fastForward(60_000);
    expect(endedReads, "An ended window makes zero meeting reads in an idle minute").toBe(0);
  } finally {
    release.resolve();
  }
});

test("declining a ring cannot release a deliberately opened preview", async ({
  actors,
  client,
}) => {
  test.setTimeout(60_000);
  const channel = await meetingChannel(actors.sender, [actors.member]);
  const caller = await client(actors.sender);
  const recipient = await client(actors.member);
  isolateContext(caller.page);
  await probeCapture(recipient.page);
  await visit(recipient, channel.id);
  const preview = await openMeetingWindow(
    recipient.page,
    recipient.page.getByRole("button", { name: "Start video call", exact: true }),
  );
  await expect.poll(() => liveTracks(preview)).toBe(1);
  await visit(caller, channel.id);
  const host = await openMeetingWindow(
    caller.page,
    caller.page.getByRole("button", { name: "Start video call", exact: true }),
  );
  await host.getByRole("button", { name: "Join meeting", exact: true }).click();
  const incoming = recipient.page.getByRole("region", {
    name: "Incoming meeting call",
    exact: true,
  });
  await incoming.getByRole("button", { name: "Decline", exact: true }).click();
  await expect(incoming).toHaveCount(0);
  expect(await liveTracks(preview)).toBe(1);
  await expect(preview.getByRole("button", { name: "Join meeting", exact: true })).toBeEnabled();
});
