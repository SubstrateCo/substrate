import { isolateContext, test, visit, type Client } from "../test-support/fixtures";
import { installMediaProbe, readMediaDiagnostics } from "./media-probe";
import {
  enablePreview,
  meetingChannel,
  openMeetingWindow,
  realMediaBrowserArgs,
} from "./test-support";
import { expect, type Page } from "@playwright/test";

test.use({
  channel: "chromium",
  launchOptions: {
    args: realMediaBrowserArgs,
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
  if (api.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(api.hostname))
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

/** Joins both people from their meeting windows and returns those windows. */
async function joinWithMedia(host: Client, guest: Client, channelId: string) {
  await visit(host, channelId);
  const hostMeeting = await openMeetingWindow(
    host.page,
    host.page.getByRole("button", { name: "Start call", exact: true }),
  );
  await enablePreview(hostMeeting);
  await hostMeeting
    .getByRole("button", { name: "Join meeting", exact: true })
    .filter({ hasText: /^Join meeting$/ })
    .click();
  await expect(hostMeeting.getByText("Waiting for someone to join", { exact: true })).toBeVisible();
  await visit(guest, channelId);
  const guestMeeting = await openMeetingWindow(
    guest.page,
    guest.page
      .getByRole("group", { name: "Conversation call", exact: true })
      .getByRole("button", { name: "Join call", exact: true }),
  );
  await enablePreview(guestMeeting);
  await guestMeeting
    .getByRole("button", { name: "Join meeting", exact: true })
    .filter({ hasText: /^Join meeting$/ })
    .click();
  for (const meeting of [hostMeeting, guestMeeting])
    await expect
      .poll(async () => !!(await connectedMedia(meeting)), {
        message: "One SDK peer publishes and decodes real video in each renderer",
        timeout: 45_000,
      })
      .toBe(true);
  return { hostMeeting, guestMeeting };
}

// Recovery does not depend on the theme, so it runs once.
test("media recovers from a real relay-session close and from a session the server retired while the relay keeps it open", async ({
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
  // The call runs in each person's meeting window. Until it opens, diagnostics read the workspace.
  let hostMeeting = host.page;
  let guestMeeting = guest.page;
  try {
    ({ hostMeeting, guestMeeting } = await joinWithMedia(host, guest, channel.id));
    const previous = (await connectedMedia(hostMeeting))!;
    const captureBefore = await cameraCapture(hostMeeting);
    expect(captureBefore.every((track) => track.readyState === "live")).toBe(true);
    await injectLocalFault(hostMeeting, previous.id, "close");
    await expect
      .poll(
        async () => {
          const peer = await connectedMedia(hostMeeting);
          return peer !== undefined && peer.id !== previous.id;
        },
        {
          message: "SDK recovery replaces the closed relay session and resumes both directions",
          timeout: 60_000,
        },
      )
      .toBe(true);
    expect(
      await cameraCapture(hostMeeting),
      "Recovery retains the same live camera capture",
    ).toEqual(captureBefore);
    const resumed = (await connectedMedia(hostMeeting))!;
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
          const peer = await connectedMedia(hostMeeting);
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
          const peer = await connectedMedia(hostMeeting);
          return (
            (peer?.current.inbound
              .filter((track) => track.kind === "audio")
              .reduce((sum, track) => sum + (track.packetsReceived ?? 0), 0) ?? 0) - audio
          );
        },
        { message: "Fresh audio RTP also resumes", timeout: 30_000 },
      )
      .toBeGreaterThan(0);
    await test.step("a media session the server retired while the relay keeps it open recovers without Reconnect", async () => {
      const retired = (await connectedMedia(hostMeeting))!;
      const rejectedPulls = async () =>
        (await readMediaDiagnostics(hostMeeting)).api.filter(
          (event) =>
            event.phase === "response" &&
            (event.status ?? 0) >= 400 &&
            /\/partytracks\/sessions\/[^/]+\/tracks\/new$/.test(event.path),
        ).length;
      // The first recovery may already have logged rejected pulls; only new ones count.
      const rejectedBefore = await rejectedPulls();
      await injectLocalFault(hostMeeting, retired.id, "fail-next");
      // The guest's new camera publication makes the host pull it into the faulted session.
      const guestRoom = guestMeeting.getByRole("region", {
        name: "Meeting in Product review",
        exact: true,
      });
      await guestRoom.getByRole("button", { name: "Turn camera off", exact: true }).click();
      await guestRoom.getByRole("button", { name: "Turn camera on", exact: true }).click();
      await expect
        .poll(rejectedPulls, {
          message: "The relay fails the host's pull and the server rejects it",
          timeout: 30_000,
        })
        .toBeGreaterThan(rejectedBefore);
      await expect
        .poll(
          async () => {
            const peer = await connectedMedia(hostMeeting);
            return peer !== undefined && peer.id !== retired.id;
          },
          {
            message: "The client replaces the retired session by itself",
            timeout: 90_000,
          },
        )
        .toBe(true);
      for (const meeting of [hostMeeting, guestMeeting]) {
        const frames = await decodedFrames(meeting);
        await expect
          .poll(async () => (await decodedFrames(meeting)) - frames, {
            message: "Decoded video advances in both directions after recovery",
            timeout: 30_000,
          })
          .toBeGreaterThan(0);
      }
      await expect(hostMeeting.getByRole("button", { name: "Reconnect", exact: true })).toHaveCount(
        0,
      );
    });

    const room = hostMeeting.getByRole("region", {
      name: "Meeting in Product review",
      exact: true,
    });
    await room.getByRole("button", { name: "Participants, 2", exact: true }).click();
    await room.getByRole("button", { name: "End meeting for everyone", exact: true }).click();
    await hostMeeting
      .getByRole("dialog")
      .getByRole("button", { name: "End meeting", exact: true })
      .click();
    await expect(guestMeeting.getByText("This meeting has ended", { exact: true })).toBeVisible();
  } finally {
    await test.info().attach("real-webrtc-recovery-diagnostics", {
      body: JSON.stringify({
        host: await readMediaDiagnostics(hostMeeting),
        guest: await readMediaDiagnostics(guestMeeting),
      }),
      contentType: "application/json",
    });
  }
});

async function decodedFrames(page: Page) {
  const peer = await connectedMedia(page);
  return peer?.current.inbound.reduce((sum, track) => sum + (track.framesDecoded ?? 0), 0) ?? 0;
}
