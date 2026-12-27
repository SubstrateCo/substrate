import { partytracksTracks } from "@substrate/contracts/meetings";

import { test, visit, type Client } from "../test-support/fixtures";
import { injectLocalFault } from "./media-fault";
import { installMediaProbe, installSyntheticScreen, readMediaDiagnostics } from "./media-probe";
import { enablePreview, meetingChannel, openMeetingWindow } from "./test-support";
import { expect, type Page } from "@playwright/test";

async function join(
  user: Client,
  channelId: string,
  host: boolean,
  cameraOnly = false,
  receiveOnly = false,
  beforeJoin?: (page: Page) => Promise<void>,
) {
  await user.page.context().grantPermissions(["camera", "microphone"]);
  await installMediaProbe(user.page);
  await installSyntheticScreen(user.page);
  await visit(user, channelId);
  const trigger = host
    ? user.page.getByRole("button", { name: "Start video call", exact: true })
    : user.page
        .getByRole("group", { name: "Conversation call", exact: true })
        .getByRole("button", { name: "Join call", exact: true });
  const meeting = await openMeetingWindow(user.page, trigger);
  if (receiveOnly) {
    await expect(
      meeting.getByRole("group", { name: "Preview controls", exact: true }),
    ).toBeVisible();
    for (const name of ["Mute microphone", "Turn camera off"]) {
      const disable = meeting.getByRole("button", { name, exact: true });
      if (await disable.count()) await disable.click();
    }
    await expect(
      meeting.getByRole("button", { name: "Unmute microphone", exact: true }),
    ).toBeVisible();
    await expect(
      meeting.getByRole("button", { name: "Turn camera on", exact: true }),
    ).toBeVisible();
  } else {
    await enablePreview(meeting);
    if (cameraOnly)
      await meeting.getByRole("button", { name: "Mute microphone", exact: true }).click();
  }
  await beforeJoin?.(meeting);
  await meeting
    .getByRole("button", { name: "Join meeting", exact: true })
    .filter({ hasText: /^Join meeting$/ })
    .click();
  return meeting;
}

async function connected(page: Page) {
  await expect
    .poll(
      async () =>
        (await readMediaDiagnostics(page)).peers.some(
          (peer) =>
            peer.current.connectionState === "connected" &&
            peer.current.inbound.some(
              (track) => track.kind === "video" && (track.framesDecoded ?? 0) > 0,
            ),
        ),
      { timeout: 45_000 },
    )
    .toBe(true);
}

// Compare against a post-toggle sample rather than the lifetime frame count.
async function expectVideoProgress(page: Page, direction: "inbound" | "outbound" = "inbound") {
  const frames = async () => {
    const { peers } = await readMediaDiagnostics(page);
    return peers.reduce((total, { current }) => {
      if (current.connectionState !== "connected") return total;
      return direction === "inbound"
        ? current.inbound.reduce((sum, track) => sum + (track.framesDecoded ?? 0), total)
        : current.outbound.reduce((sum, track) => sum + (track.framesEncoded ?? 0), total);
    }, 0);
  };
  const baseline = await frames();
  await expect
    .poll(frames, { message: `Fresh ${direction} video after the toggle`, timeout: 18_000 })
    .toBeGreaterThanOrEqual(baseline + 3);
}

async function captureTracks(page: Page) {
  return page
    .getByLabel("Your camera preview", { exact: true })
    .evaluate((video: HTMLVideoElement) => {
      const stream = video.srcObject;
      if (!(stream instanceof MediaStream)) throw new Error("Missing camera stream.");
      const w: Window & { __toggleCapture?: MediaStreamTrack[] } = window;
      if (!stream.getVideoTracks().length) throw new Error("Missing camera capture track.");
      w.__toggleCapture = stream.getTracks();
      if (w.__toggleCapture.some((track) => track.readyState !== "live"))
        throw new Error("Camera capture is not live.");
      return w.__toggleCapture.map((track) => track.id);
    });
}

async function assertContinuous(
  page: Page,
  before: Awaited<ReturnType<typeof readMediaDiagnostics>>,
) {
  const after = await readMediaDiagnostics(page);
  expect(
    after.peers.map((peer) => peer.id),
    "No replacement peer is created",
  ).toEqual(before.peers.map((peer) => peer.id));
  for (const peer of after.peers) {
    const previous = before.peers.find((item) => item.id === peer.id)!;
    if (previous.current.connectionState === "closed") continue;
    expect(peer.current.connectionState).toBe("connected");
    expect(
      peer.events
        .slice(previous.events.length)
        .filter(
          (event) =>
            event.event === "connectionstatechange" && event.state.connectionState !== "connected",
        ),
      "No transport interruption occurs between samples",
    ).toEqual([]);
  }
  expect(
    after.api
      .slice(before.api.length)
      .filter(
        (event) =>
          event.phase === "request" &&
          (event.path.endsWith("/sessions/new") || event.path.endsWith("/tracks/close")),
      ),
    "Toggles need neither a new session nor a track-close negotiation",
  ).toEqual([]);
  return after;
}

for (const cameraOnly of [false, true]) {
  test(`muting the ${cameraOnly ? "camera" : "microphone"} transport anchor keeps fallback RTP and incoming video on the same connection`, async ({
    actors,
    client,
  }) => {
    test.setTimeout(150_000);
    const channel = await meetingChannel(actors.sender, [actors.member]);
    const host = await join(await client(actors.sender), channel.id, true, cameraOnly);
    const guest = await join(await client(actors.member), channel.id, false);
    try {
      await connected(host);
      await connected(guest);
      const captures = await captureTracks(host);
      const before = await readMediaDiagnostics(host);
      const guestBefore = await readMediaDiagnostics(guest);
      if (!cameraOnly)
        await host.getByRole("button", { name: "Mute microphone", exact: true }).click();
      await host.getByRole("button", { name: "Turn camera off", exact: true }).click();
      await expect
        .poll(() =>
          host.evaluate(() => {
            const w: Window & { __toggleCapture?: MediaStreamTrack[] } = window;
            return (
              !!w.__toggleCapture?.length &&
              w.__toggleCapture.every((track) => track.readyState === "ended")
            );
          }),
        )
        .toBe(true);
      await expect(guest.getByLabel("Participant video", { exact: true })).toHaveCount(0);
      await expect(guest.getByLabel("Microphone muted", { exact: true })).toHaveCount(1);
      let previous = before;
      const outboundPackets = (data: typeof before, kind: string) =>
        data.peers
          .flatMap((peer) => peer.current.outbound)
          .filter((track) => track.kind === kind)
          .reduce((sum, track) => sum + (track.packetsSent ?? 0), 0);
      const inboundFrames = (data: typeof before) =>
        data.peers
          .flatMap((peer) => peer.current.inbound)
          .reduce((sum, track) => sum + (track.framesDecoded ?? 0), 0);
      const kinds = cameraOnly ? ["video"] : ["audio", "video"];
      for (let sample = 0; sample < 3; sample++) {
        // Wait for fresh outbound fallback RTP and unrelated inbound video across consecutive
        // intervals rather than sleeping a fixed production minute against the local test SFU.
        let latest = previous;
        await expect
          .poll(
            async () => {
              latest = await assertContinuous(host, before);
              return (
                kinds.every(
                  (kind) => outboundPackets(latest, kind) > outboundPackets(previous, kind),
                ) && inboundFrames(latest) > inboundFrames(previous)
              );
            },
            {
              message: `Fallback RTP and unrelated incoming video advance in interval ${sample}`,
              timeout: 15_000,
              intervals: [250, 500],
            },
          )
          .toBe(true);
        previous = latest;
      }
      await assertContinuous(guest, guestBefore);
      await host.getByRole("button", { name: "Turn camera on", exact: true }).click();
      if (!cameraOnly)
        await host.getByRole("button", { name: "Unmute microphone", exact: true }).click();
      await expect(guest.getByLabel("Participant video", { exact: true })).toHaveCount(1);
      await expect
        .poll(() =>
          guest
            .getByLabel("Participant video", { exact: true })
            .evaluate((video: HTMLVideoElement) => {
              if (!video.videoWidth || !video.videoHeight) return false;
              const canvas = document.createElement("canvas");
              canvas.width = canvas.height = 16;
              const context = canvas.getContext("2d")!;
              context.drawImage(video, 0, 0, 16, 16);
              return context
                .getImageData(0, 0, 16, 16)
                .data.some((value, index) => index % 4 !== 3 && value > 16);
            }),
        )
        .toBe(true);
      await expect
        .poll(async () => {
          const ids = await captureTracks(host);
          return ids.every((id) => !captures.includes(id));
        })
        .toBe(true);
      await assertContinuous(host, before);
      await assertContinuous(guest, guestBefore);
    } finally {
      for (const [name, page] of [
        ["host", host],
        ["guest", guest],
      ] as const)
        await test.info().attach(`toggle-${name}`, {
          body: JSON.stringify(await readMediaDiagnostics(page)),
          contentType: "application/json",
        });
    }
  });
}

test("a receive-first transport survives stopping the anchor camera and toggling local screen share", async ({
  actors,
  client,
}) => {
  test.setTimeout(90_000);
  const channel = await meetingChannel(actors.sender, [actors.member]);
  const host = await join(await client(actors.sender), channel.id, true, true);
  const guest = await join(await client(actors.member), channel.id, false, false, true);
  await connected(guest);
  const before = await readMediaDiagnostics(guest);
  await host.getByRole("button", { name: "Turn camera off", exact: true }).click();
  await guest.getByRole("button", { name: "Share screen", exact: true }).click();
  await expect(host.getByRole("button", { name: "Stop sharing", exact: true })).toHaveCount(0);
  await expect(guest.getByRole("button", { name: "Stop sharing", exact: true })).toBeVisible();
  await guest.getByRole("button", { name: "Stop sharing", exact: true }).click();
  await guest.getByRole("button", { name: "Turn camera on", exact: true }).click();
  await expect(host.getByLabel("Participant video", { exact: true })).toHaveCount(1);
  await expectVideoProgress(host);
  await assertContinuous(guest, before);
});

test("starting and stopping screen share does not reconnect an established audio-video call", async ({
  actors,
  client,
}) => {
  test.setTimeout(90_000);
  const channel = await meetingChannel(actors.sender, [actors.member]);
  const host = await join(await client(actors.sender), channel.id, true);
  const guest = await join(await client(actors.member), channel.id, false);
  await connected(host);
  await connected(guest);
  const before = await readMediaDiagnostics(host);
  const guestBefore = await readMediaDiagnostics(guest);
  for (let attempt = 0; attempt < 2; attempt++) {
    await host.getByRole("button", { name: "Share screen", exact: true }).click();
    await expect(
      guest.getByText(`${actors.sender.name} is sharing`, { exact: true }),
    ).toBeVisible();
    await expect
      .poll(() =>
        guest
          .locator("video")
          .evaluateAll((videos: HTMLVideoElement[]) =>
            videos.some(
              (video) =>
                video.videoWidth === 1280 && video.videoHeight === 720 && video.currentTime > 0,
            ),
          ),
      )
      .toBe(true);
    await host.getByRole("button", { name: "Stop sharing", exact: true }).click();
    await expect(guest.getByText(`${actors.sender.name} is sharing`, { exact: true })).toHaveCount(
      0,
    );
  }
  await Promise.all([expectVideoProgress(host), expectVideoProgress(guest)]);
  await assertContinuous(host, before);
  await assertContinuous(guest, guestBefore);
});

test("a screen-only first publication survives stop and restart without replacing the shared peer", async ({
  actors,
  client,
}) => {
  test.setTimeout(90_000);
  const channel = await meetingChannel(actors.sender, [actors.member]);
  const host = await join(await client(actors.sender), channel.id, true, false, true);
  const guest = await join(await client(actors.member), channel.id, false, false, true);
  await host.getByRole("button", { name: "Share screen", exact: true }).click();
  await connected(guest);
  await expect
    .poll(async () =>
      (await readMediaDiagnostics(host)).peers.some(
        (peer) =>
          peer.current.connectionState === "connected" &&
          peer.current.outbound.some(
            (track) => track.kind === "video" && (track.packetsSent ?? 0) > 0,
          ),
      ),
    )
    .toBe(true);
  const before = await readMediaDiagnostics(host);
  const guestBefore = await readMediaDiagnostics(guest);
  await host.getByRole("button", { name: "Stop sharing", exact: true }).click();
  // With no camera or microphone, only the screen fallback can produce these frames.
  await expectVideoProgress(host, "outbound");
  await assertContinuous(host, before);
  await assertContinuous(guest, guestBefore);
  await host.getByRole("button", { name: "Share screen", exact: true }).click();
  await expect(guest.getByText(`${actors.sender.name} is sharing`, { exact: true })).toBeVisible();
  await expectVideoProgress(guest);
  await assertContinuous(host, before);
  await assertContinuous(guest, guestBefore);
});

test("simultaneous shares keep both screens live without disconnecting the first received transport", async ({
  actors,
  client,
}) => {
  test.setTimeout(90_000);
  const channel = await meetingChannel(actors.sender, [actors.member]);
  const host = await join(await client(actors.sender), channel.id, true, false, true);
  const guest = await join(await client(actors.member), channel.id, false, false, true);
  await host.getByRole("button", { name: "Share screen", exact: true }).click();
  await connected(guest);
  const before = await readMediaDiagnostics(guest);
  // The first received screen is the BUNDLE tag and must survive starting another share.
  await guest.getByRole("button", { name: "Share screen", exact: true }).click();
  await expect(guest.getByRole("button", { name: "Stop sharing", exact: true })).toBeVisible();
  for (const page of [host, guest]) {
    for (const name of [actors.sender.name, actors.member.name]) {
      const video = page
        .getByRole("group", { name: `${name}'s shared screen`, exact: true })
        .locator("video");
      await expect(video).toHaveCount(1);
      const baseline = await video.evaluate((element: HTMLVideoElement) => element.currentTime);
      await expect
        .poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime))
        .toBeGreaterThan(baseline);
    }
  }
  await assertContinuous(guest, before);
  await guest
    .getByRole("button", { name: `Focus ${actors.sender.name}'s screen`, exact: true })
    .click();
  await expectVideoProgress(guest);
  await guest.getByRole("button", { name: "Show all shares", exact: true }).click();
  await host.getByRole("button", { name: "Stop sharing", exact: true }).click();
  await connected(host);
  await expect(host.getByText(`${actors.member.name} is sharing`, { exact: true })).toBeVisible();
  await expect
    .poll(() =>
      host
        .locator("video")
        .evaluateAll((videos: HTMLVideoElement[]) =>
          videos.some(
            (video) =>
              video.videoWidth === 1280 && video.videoHeight === 720 && video.currentTime > 0,
          ),
        ),
    )
    .toBe(true);
  await expectVideoProgress(host);
});

test("muting while the first publication answer is delayed cannot deadlock capture replacement", async ({
  actors,
  client,
}) => {
  test.setTimeout(90_000);
  const channel = await meetingChannel(actors.sender, [actors.member]);
  const paused = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let held = false;
  const host = await join(
    await client(actors.sender),
    channel.id,
    true,
    false,
    false,
    async (meeting) => {
      await captureTracks(meeting);
      await meeting.route("**/partytracks/sessions/*/tracks/new?*", async (route) => {
        const body = partytracksTracks.parse(route.request().postDataJSON());
        if (held || !body.tracks.some((track) => track.location === "local"))
          return route.continue();
        held = true;
        // Delay the first real publication answer, not a later subscription answer.
        const response = await route.fetch();
        expect(response.ok()).toBe(true);
        paused.resolve();
        await release.promise;
        await route.fulfill({ response });
      });
    },
  );
  try {
    // The guest creates demand for the host's first publication.
    const guest = await join(await client(actors.member), channel.id, false);
    await paused.promise;
    await host.getByRole("button", { name: "Mute microphone", exact: true }).click();
    await host.getByRole("button", { name: "Turn camera off", exact: true }).click();
    release.resolve();
    await connected(host);
    await expect
      .poll(async () => {
        const data = await readMediaDiagnostics(host);
        return data.peers.some((peer) =>
          ["audio", "video"].every((kind) =>
            peer.current.outbound.some(
              (track) => track.kind === kind && (track.packetsSent ?? 0) > 0,
            ),
          ),
        );
      })
      .toBe(true);
    await expect
      .poll(() =>
        host.evaluate(() => {
          const w: Window & { __toggleCapture?: MediaStreamTrack[] } = window;
          return (
            !!w.__toggleCapture?.length &&
            w.__toggleCapture.every((track) => track.readyState === "ended")
          );
        }),
      )
      .toBe(true);
    const data = await readMediaDiagnostics(host);
    expect(data.peers).toHaveLength(1);
    expect(
      data.api.filter((event) => event.phase === "request" && event.path.endsWith("/tracks/close")),
    ).toEqual([]);
    await expect(guest.getByLabel("Participant video", { exact: true })).toHaveCount(0);
  } finally {
    release.resolve();
    await host.unroute("**/partytracks/sessions/*/tracks/new?*");
  }
});

test("recovery while both sources are off never reopens capture and can later resume real media", async ({
  actors,
  client,
}) => {
  test.setTimeout(90_000);
  const channel = await meetingChannel(actors.sender, [actors.member]);
  const host = await join(await client(actors.sender), channel.id, true);
  const guest = await join(await client(actors.member), channel.id, false);
  await connected(host);
  await connected(guest);
  await host.evaluate(() => {
    const w: Window & { __toggleAcquisitions?: number } = window;
    w.__toggleAcquisitions = 0;
    const acquire = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (constraints) => {
      w.__toggleAcquisitions = (w.__toggleAcquisitions ?? 0) + 1;
      return acquire(constraints);
    };
  });
  await host.getByRole("button", { name: "Mute microphone", exact: true }).click();
  await host.getByRole("button", { name: "Turn camera off", exact: true }).click();
  const peer = (await readMediaDiagnostics(host)).peers.find(
    (item) => item.current.connectionState === "connected",
  )!;
  await injectLocalFault(host, peer.id, "close");
  await expect
    .poll(
      async () =>
        (await readMediaDiagnostics(host)).peers.some(
          (item) =>
            item.id !== peer.id &&
            item.current.connectionState === "connected" &&
            item.current.outbound.some(
              (track) => track.kind === "video" && (track.packetsSent ?? 0) > 0,
            ) &&
            item.current.inbound.some(
              (track) => track.kind === "video" && (track.framesDecoded ?? 0) > 0,
            ),
        ),
      { timeout: 60_000 },
    )
    .toBe(true);
  expect(
    await host.evaluate(() => {
      const w: Window & { __toggleAcquisitions?: number } = window;
      return w.__toggleAcquisitions;
    }),
  ).toBe(0);
  await expect(host.getByLabel("Your camera preview", { exact: true })).toHaveCount(0);
  await expect(guest.getByLabel("Participant video", { exact: true })).toHaveCount(0);
  const recovered = await readMediaDiagnostics(host);
  await host.getByRole("button", { name: "Turn camera on", exact: true }).click();
  await host.getByRole("button", { name: "Unmute microphone", exact: true }).click();
  await expect(guest.getByLabel("Participant video", { exact: true })).toHaveCount(1);
  await assertContinuous(host, recovered);
});
