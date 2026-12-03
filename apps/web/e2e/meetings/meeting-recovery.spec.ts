import { inviteMember, isolateContext, test, visit, type Actor } from "../test-support/fixtures";
import { installMediaProbe, readMediaDiagnostics } from "./media-probe";
import {
  captureMeetingScreen,
  enablePreview,
  meetingChannel,
  meetingThemes,
  setMeetingTheme,
} from "./test-support";
import { expect, type Page } from "@playwright/test";

test.use({
  channel: "chromium",
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  },
});

async function connectedReceiver(page: Page) {
  const diagnostics = await readMediaDiagnostics(page);
  return diagnostics.peers.find(
    (peer) =>
      peer.current.connectionState === "connected" &&
      peer.current.inbound.some(
        (track) => track.kind === "video" && (track.framesDecoded ?? 0) > 0,
      ),
  );
}

async function connectedSender(page: Page) {
  const diagnostics = await readMediaDiagnostics(page);
  return diagnostics.peers.find(
    (peer) =>
      peer.current.connectionState === "connected" &&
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

async function closeLocalReceiveSession(page: Page, peerId: number) {
  if (process.env.CLOUDFLARE_SFU_API_URL !== "http://127.0.0.1:8788/v1")
    throw new Error("Recovery fault injection requires the local SFU on 127.0.0.1:8788.");
  const secret = process.env.CLOUDFLARE_SFU_APP_SECRET;
  if (!secret) throw new Error("The local SFU test secret must be set.");
  // Only the selected peer's remote ICE fragment leaves the page. Neither it nor SDP
  // is included in diagnostics, assertions, request attachments, or error messages.
  const iceUsernameFragment = await page.evaluate((id) => {
    const probeWindow: Window & { __meetingPeers?: RTCPeerConnection[] } = window;
    const peer = probeWindow.__meetingPeers?.[id - 1];
    if (!peer || peer.connectionState !== "connected")
      throw new Error("The selected receiving PC is no longer connected.");
    const fragment = peer.remoteDescription?.sdp.match(/^a=ice-ufrag:(.+)$/m)?.[1]?.trim();
    if (!fragment) throw new Error("The selected receiving PC has no remote ICE fragment.");
    return fragment;
  }, peerId);
  // Node fetch avoids Playwright request diagnostics retaining the sensitive selector.
  const response = await fetch("http://127.0.0.1:8788/__local/fault/close", {
    method: "POST",
    headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
    body: JSON.stringify({ iceUsernameFragment }),
  });
  await response.body?.cancel();
  expect(response.status, "The authenticated local relay closes the selected session").toBe(200);
}

for (const theme of meetingThemes) {
  test(`explicit reconnect restores fresh RTP after a real receive-session relay close (${theme})`, async ({
    account,
    actors,
    client,
  }) => {
    test.setTimeout(240_000);
    const renamed = await account.request.post("/api/auth/update-user", {
      data: { name: "Casey" },
    });
    expect(renamed.ok()).toBe(true);
    const invitation = await inviteMember(actors.sender, account.email);
    const accepted = await account.request.post("/api/auth/organization/accept-invitation", {
      data: { invitationId: invitation.id },
    });
    expect(accepted.ok()).toBe(true);
    const activated = await account.request.post("/api/auth/organization/set-active", {
      data: { organizationId: actors.sender.organizationId },
    });
    expect(activated.ok()).toBe(true);
    const observerActor: Actor = {
      ...account,
      name: "Casey",
      organizationId: actors.sender.organizationId,
      organizationName: actors.sender.organizationName,
      state: await account.request.storageState(),
    };
    const channel = await meetingChannel(
      actors.sender,
      [actors.member, observerActor],
      "Product review",
    );
    const host = await client(actors.sender);
    const guest = await client(actors.member);
    const observer = await client(observerActor);
    for (const user of [host, guest, observer]) {
      isolateContext(user.page);
      await user.page.context().grantPermissions(["camera", "microphone"]);
      await setMeetingTheme(user.page, theme);
      await installMediaProbe(user.page);
    }
    try {
      await visit(host, channel.id);
      await host.page.getByRole("button", { name: "Start call", exact: true }).click();
      await enablePreview(host.page);
      await host.page
        .getByRole("button", { name: "Join meeting", exact: true })
        .filter({ hasText: /^Join meeting$/ })
        .click();
      await expect(host.page.getByText("You’re the first one here", { exact: true })).toBeVisible();
      await visit(guest, channel.id);
      await guest.page
        .getByRole("group", { name: "Conversation call", exact: true })
        .getByRole("button", { name: "Join call", exact: true })
        .click();
      await enablePreview(guest.page);
      await guest.page
        .getByRole("button", { name: "Join meeting", exact: true })
        .filter({ hasText: /^Join meeting$/ })
        .click();
      // A third, camera-off receiver keeps legitimate demand for both publishers' media
      // throughout the fault. Without it, stopping publication could be correct.
      await visit(observer, channel.id);
      await observer.page
        .getByRole("group", { name: "Conversation call", exact: true })
        .getByRole("button", { name: "Join call", exact: true })
        .click();
      await observer.page
        .getByRole("button", { name: "Join meeting", exact: true })
        .filter({ hasText: /^Join meeting$/ })
        .click();
      for (const user of [host, guest, observer])
        await expect
          .poll(async () => !!(await connectedReceiver(user.page)), {
            message: "Every receiver decodes real remote video before the relay fault",
            timeout: 45_000,
          })
          .toBe(true);
      const failedReceiver = await connectedReceiver(host.page);
      expect(failedReceiver, "The host has an established receiving PC").toBeDefined();
      const healthySender = await connectedSender(host.page);
      expect(
        healthySender,
        "The same browser has a separate established publishing PC",
      ).toBeDefined();
      expect(healthySender!.id).not.toBe(failedReceiver!.id);
      const captureBefore = await cameraCapture(host.page);
      expect(captureBefore.every((track) => track.readyState === "live")).toBe(true);

      // Permanently close only the receiving PC's real relay session. HTTP, WebSocket,
      // and the host's separate send session remain online.
      await closeLocalReceiveSession(host.page, failedReceiver!.id);
      await expect
        .poll(
          async () => {
            const diagnostics = await readMediaDiagnostics(host.page);
            return (
              diagnostics.peers
                .find((peer) => peer.id === failedReceiver!.id)
                ?.events.some(({ state }) => state.connectionState === "failed") ?? false
            );
          },
          {
            message: "The selected native receiving PC reaches connectionState failed",
            timeout: 45_000,
          },
        )
        .toBe(true);
      const room = host.page.getByRole("region", {
        name: "Meeting in Product review",
        exact: true,
      });
      const reconnect = room.getByRole("button", { name: "Reconnect", exact: true });
      await expect(reconnect).toBeVisible({ timeout: 15_000 });
      await expect(
        room.getByRole("button", { name: "Turn camera off", exact: true }),
      ).toBeVisible();
      await expect(
        room.getByRole("button", { name: "Mute microphone", exact: true }),
      ).toBeVisible();
      await expect(
        room.getByRole("button", { name: "Participants, 3", exact: true }),
      ).toBeVisible();
      expect(
        await cameraCapture(host.page),
        "Network recovery retains the same live camera capture",
      ).toEqual(captureBefore);
      const hostDuringFailure = await readMediaDiagnostics(host.page);
      const retainedSender = hostDuringFailure.peers.find((peer) => peer.id === healthySender!.id);
      expect(
        retainedSender?.current.connectionState,
        "The same browser retains its original healthy publishing PC",
      ).toBe("connected");
      const healthyPackets = retainedSender!.current.outbound.reduce(
        (sum, track) => sum + (track.packetsSent ?? 0),
        0,
      );
      await expect
        .poll(
          async () => {
            const diagnostics = await readMediaDiagnostics(host.page);
            const sender = diagnostics.peers.find((peer) => peer.id === healthySender!.id);
            if (sender?.current.connectionState !== "connected") return 0;
            return (
              sender.current.outbound.reduce((sum, track) => sum + (track.packetsSent ?? 0), 0) -
              healthyPackets
            );
          },
          {
            message: "A failed receiving path does not retire the same browser's healthy sender",
            timeout: 10_000,
          },
        )
        .toBeGreaterThan(0);
      const observerReceiver = await connectedReceiver(observer.page);
      expect(
        observerReceiver,
        "The third receiver remains connected during the fault",
      ).toBeDefined();
      const observerFrames = observerReceiver!.current.inbound.reduce(
        (sum, track) => sum + (track.framesDecoded ?? 0),
        0,
      );
      await expect
        .poll(
          async () => {
            const diagnostics = await readMediaDiagnostics(observer.page);
            const receiver = diagnostics.peers.find((peer) => peer.id === observerReceiver!.id);
            if (receiver?.current.connectionState !== "connected") return 0;
            return (
              receiver.current.inbound.reduce((sum, track) => sum + (track.framesDecoded ?? 0), 0) -
              observerFrames
            );
          },
          {
            message: "The unaffected third receiver keeps decoding during the fault",
            timeout: 10_000,
          },
        )
        .toBeGreaterThan(0);
      await captureMeetingScreen(host.page, theme, "recovery-relay-session-closed-synthetic-media");
      await test.info().attach(`recovery-fault-${theme}`, {
        body: JSON.stringify(
          {
            fault: "Selected host receive session closed at the local relay; HTTP remains online",
            failedReceiverId: failedReceiver!.id,
            healthySenderId: healthySender!.id,
            host: await readMediaDiagnostics(host.page),
            guest: await readMediaDiagnostics(guest.page),
            observer: await readMediaDiagnostics(observer.page),
          },
          null,
          2,
        ),
        contentType: "application/json",
      });

      const beforeReconnect = await readMediaDiagnostics(host.page);
      const previousIds = new Set(beforeReconnect.peers.map((peer) => peer.id));
      // The old relay session stays closed. Only the normal replacement-PC workflow
      // can establish a new session and restore media.
      await reconnect.click();
      await expect
        .poll(
          async () => {
            const receiver = await connectedReceiver(host.page);
            return receiver !== undefined && !previousIds.has(receiver.id);
          },
          {
            message: "Explicit Reconnect creates a replacement PC that decodes new remote video",
            timeout: 45_000,
          },
        )
        .toBe(true);
      const resumed = await connectedReceiver(host.page);
      expect(resumed).toBeDefined();
      const resumedFrames = resumed!.current.inbound.reduce(
        (sum, track) => sum + (track.framesDecoded ?? 0),
        0,
      );
      const resumedAudio = resumed!.current.inbound
        .filter((track) => track.kind === "audio")
        .reduce((sum, track) => sum + (track.packetsReceived ?? 0), 0);
      await expect
        .poll(
          async () => {
            const diagnostics = await readMediaDiagnostics(host.page);
            const receiver = diagnostics.peers.find((peer) => peer.id === resumed!.id);
            return (
              (receiver?.current.inbound.reduce(
                (sum, track) => sum + (track.framesDecoded ?? 0),
                0,
              ) ?? 0) - resumedFrames
            );
          },
          {
            message: "Decoded frames keep advancing on the replacement PC, not stale totals",
            timeout: 30_000,
          },
        )
        .toBeGreaterThan(0);
      await expect
        .poll(
          async () => {
            const diagnostics = await readMediaDiagnostics(host.page);
            const receiver = diagnostics.peers.find((peer) => peer.id === resumed!.id);
            return (
              (receiver?.current.inbound
                .filter((track) => track.kind === "audio")
                .reduce((sum, track) => sum + (track.packetsReceived ?? 0), 0) ?? 0) - resumedAudio
            );
          },
          { message: "Fresh audio RTP also resumes on the replacement PC", timeout: 30_000 },
        )
        .toBeGreaterThan(0);
      expect(await cameraCapture(host.page)).toEqual(captureBefore);
      await expect(reconnect).toHaveCount(0);
      await captureMeetingScreen(host.page, theme, "recovery-restored-synthetic-media");
      await room.getByRole("button", { name: "Participants, 3", exact: true }).click();
      await room.getByRole("button", { name: "End meeting for everyone", exact: true }).click();
      await host.page
        .getByRole("dialog")
        .getByRole("button", { name: "End meeting", exact: true })
        .click();
      await expect(guest.page.getByText("This meeting has ended", { exact: true })).toBeVisible();
    } finally {
      await test.info().attach(`real-webrtc-recovery-diagnostics-${theme}`, {
        body: JSON.stringify(
          {
            host: await readMediaDiagnostics(host.page),
            guest: await readMediaDiagnostics(guest.page),
            observer: await readMediaDiagnostics(observer.page),
          },
          null,
          2,
        ),
        contentType: "application/json",
      });
    }
  });
}
