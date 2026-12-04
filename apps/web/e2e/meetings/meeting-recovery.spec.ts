import { isolateContext, test, visit, type Client } from "../test-support/fixtures";
import { installMediaProbe, readMediaDiagnostics } from "./media-probe";
import { enablePreview, meetingChannel, meetingThemes, setMeetingTheme } from "./test-support";
import { expect, type Page } from "@playwright/test";

test.use({
  channel: "chromium",
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  },
});

async function connectedMedia(page: Page) {
  const diagnostics = await readMediaDiagnostics(page);
  return diagnostics.peers.find(
    (peer) =>
      peer.current.connectionState === "connected" &&
      peer.current.inbound.some(
        (track) => track.kind === "video" && (track.framesDecoded ?? 0) > 0,
      ) &&
      peer.current.outbound.some((track) => track.kind === "video" && (track.packetsSent ?? 0) > 0),
  );
}

async function cameraCapture(page: Page) {
  return page
    .locator('video[aria-label="Your camera preview"]')
    .evaluate((video: HTMLVideoElement) => {
      if (!(video.srcObject instanceof MediaStream))
        throw new Error("Local preview has no capture stream.");
      return video.srcObject
        .getVideoTracks()
        .map((track) => ({ id: track.id, readyState: track.readyState }));
    });
}

/** `close` ends the relay session; `fail-next` fails its next tracks/new and keeps it connected. */
async function injectLocalFault(page: Page, peerId: number, fault: "close" | "fail-next") {
  const api = new URL(process.env.CLOUDFLARE_SFU_API_URL ?? "");
  if (api.protocol !== "http:" || api.hostname !== "127.0.0.1")
    throw new Error("Recovery fault injection requires the local SFU.");
  const secret = process.env.CLOUDFLARE_SFU_APP_SECRET;
  if (!secret) throw new Error("The local SFU test secret must be set.");
  // Keep the sensitive selector out of Playwright request diagnostics and attachments.
  const iceUsernameFragment = await page.evaluate((id) => {
    const probe: Window & { __meetingPeers?: RTCPeerConnection[] } = window;
    const peer = probe.__meetingPeers?.[id - 1];
    if (!peer || peer.connectionState !== "connected")
      throw new Error("The selected peer is no longer connected.");
    const fragment = peer.remoteDescription?.sdp.match(/^a=ice-ufrag:(.+)$/m)?.[1]?.trim();
    if (!fragment) throw new Error("The selected peer has no remote ICE fragment.");
    return fragment;
  }, peerId);
  const response = await fetch(new URL(`/__local/fault/${fault}`, api), {
    method: "POST",
    headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
    body: JSON.stringify({ iceUsernameFragment }),
  });
  await response.body?.cancel();
  expect(response.status, "The authenticated local relay faults the selected session").toBe(200);
}

async function joinWithMedia(host: Client, guest: Client, channelId: string) {
  await visit(host, channelId);
  await host.page.getByRole("button", { name: "Start call", exact: true }).click();
  await enablePreview(host.page);
  await host.page
    .getByRole("button", { name: "Join meeting", exact: true })
    .filter({ hasText: /^Join meeting$/ })
    .click();
  await expect(host.page.getByText("You’re the first one here", { exact: true })).toBeVisible();
  await visit(guest, channelId);
  await guest.page
    .getByRole("group", { name: "Conversation call", exact: true })
    .getByRole("button", { name: "Join call", exact: true })
    .click();
  await enablePreview(guest.page);
  await guest.page
    .getByRole("button", { name: "Join meeting", exact: true })
    .filter({ hasText: /^Join meeting$/ })
    .click();
  for (const user of [host, guest])
    await expect
      .poll(async () => !!(await connectedMedia(user.page)), {
        message: "One SDK peer publishes and decodes real video in each renderer",
        timeout: 45_000,
      })
      .toBe(true);
}

for (const theme of meetingThemes) {
  test(`PartyTracks restores duplex RTP after a real relay-session close (${theme})`, async ({
    actors,
    client,
  }) => {
    test.setTimeout(180_000);
    const channel = await meetingChannel(actors.sender, [actors.member]);
    const host = await client(actors.sender);
    const guest = await client(actors.member);
    for (const user of [host, guest]) {
      isolateContext(user.page);
      await user.page.context().grantPermissions(["camera", "microphone"]);
      await setMeetingTheme(user.page, theme);
      await installMediaProbe(user.page);
    }
    try {
      await joinWithMedia(host, guest, channel.id);
      const previous = (await connectedMedia(host.page))!;
      const captureBefore = await cameraCapture(host.page);
      expect(captureBefore.every((track) => track.readyState === "live")).toBe(true);
      await injectLocalFault(host.page, previous.id, "close");
      await expect
        .poll(
          async () => {
            const peer = await connectedMedia(host.page);
            return peer !== undefined && peer.id !== previous.id;
          },
          {
            message: "SDK recovery replaces the closed relay session and resumes both directions",
            timeout: 60_000,
          },
        )
        .toBe(true);
      expect(
        await cameraCapture(host.page),
        "Recovery retains the same live camera capture",
      ).toEqual(captureBefore);
      const resumed = (await connectedMedia(host.page))!;
      const frames = resumed.current.inbound.reduce(
        (sum, track) => sum + (track.framesDecoded ?? 0),
        0,
      );
      const audio = resumed.current.inbound
        .filter((track) => track.kind === "audio")
        .reduce((sum, track) => sum + (track.packetsReceived ?? 0), 0);
      await expect
        .poll(
          async () => {
            const peer = await connectedMedia(host.page);
            return (
              (peer?.current.inbound.reduce((sum, track) => sum + (track.framesDecoded ?? 0), 0) ??
                0) - frames
            );
          },
          { message: "Decoded video keeps advancing after recovery", timeout: 30_000 },
        )
        .toBeGreaterThan(0);
      await expect
        .poll(
          async () => {
            const peer = await connectedMedia(host.page);
            return (
              (peer?.current.inbound
                .filter((track) => track.kind === "audio")
                .reduce((sum, track) => sum + (track.packetsReceived ?? 0), 0) ?? 0) - audio
            );
          },
          { message: "Fresh audio RTP also resumes", timeout: 30_000 },
        )
        .toBeGreaterThan(0);
      const room = host.page.getByRole("region", {
        name: "Meeting in Product review",
        exact: true,
      });
      await room.getByRole("button", { name: "Participants, 2", exact: true }).click();
      await room.getByRole("button", { name: "End meeting for everyone", exact: true }).click();
      await host.page
        .getByRole("dialog")
        .getByRole("button", { name: "End meeting", exact: true })
        .click();
      await expect(guest.page.getByText("This meeting has ended", { exact: true })).toBeVisible();
    } finally {
      await test.info().attach(`real-webrtc-recovery-diagnostics-${theme}`, {
        body: JSON.stringify({
          host: await readMediaDiagnostics(host.page),
          guest: await readMediaDiagnostics(guest.page),
        }),
        contentType: "application/json",
      });
    }
  });
}

async function decodedFrames(page: Page) {
  const peer = await connectedMedia(page);
  return peer?.current.inbound.reduce((sum, track) => sum + (track.framesDecoded ?? 0), 0) ?? 0;
}

test("a media session the server retired while the relay keeps it open recovers without Reconnect", async ({
  actors,
  client,
}) => {
  test.setTimeout(180_000);
  const channel = await meetingChannel(actors.sender, [actors.member]);
  const host = await client(actors.sender);
  const guest = await client(actors.member);
  for (const user of [host, guest]) {
    isolateContext(user.page);
    await user.page.context().grantPermissions(["camera", "microphone"]);
    await installMediaProbe(user.page);
  }
  try {
    await joinWithMedia(host, guest, channel.id);
    const previous = (await connectedMedia(host.page))!;
    await injectLocalFault(host.page, previous.id, "fail-next");
    // The guest's new camera publication makes the host pull it into the faulted session.
    const guestRoom = guest.page.getByRole("region", {
      name: "Meeting in Product review",
      exact: true,
    });
    await guestRoom.getByRole("button", { name: "Turn camera off", exact: true }).click();
    await guestRoom.getByRole("button", { name: "Turn camera on", exact: true }).click();
    await expect
      .poll(
        async () =>
          (await readMediaDiagnostics(host.page)).api.some(
            (event) =>
              event.phase === "response" &&
              (event.status ?? 0) >= 400 &&
              /\/partytracks\/sessions\/[^/]+\/tracks\/new$/.test(event.path),
          ),
        { message: "The relay fails the host's pull and the server rejects it", timeout: 30_000 },
      )
      .toBe(true);
    await expect
      .poll(
        async () => {
          const peer = await connectedMedia(host.page);
          return peer !== undefined && peer.id !== previous.id;
        },
        {
          message: "The client replaces the retired session by itself",
          timeout: 90_000,
        },
      )
      .toBe(true);
    for (const user of [host, guest]) {
      const frames = await decodedFrames(user.page);
      await expect
        .poll(async () => (await decodedFrames(user.page)) - frames, {
          message: "Decoded video advances in both directions after recovery",
          timeout: 30_000,
        })
        .toBeGreaterThan(0);
    }
    await expect(host.page.getByRole("button", { name: "Reconnect", exact: true })).toHaveCount(0);
  } finally {
    await test.info().attach("retired-session-recovery-diagnostics", {
      body: JSON.stringify({
        host: await readMediaDiagnostics(host.page),
        guest: await readMediaDiagnostics(guest.page),
      }),
      contentType: "application/json",
    });
  }
});
