import { test, visit } from "../test-support/fixtures";
import { installMediaProbe, readMediaDiagnostics } from "./media-probe";
import {
  enablePreview,
  meetingChannel,
  openMeetingWindow,
  realMediaBrowserArgs,
} from "./test-support";
import { expect, type Page } from "@playwright/test";

test.use({ channel: "chromium", launchOptions: { args: realMediaBrowserArgs } });

async function mediaReady(
  page: Page,
  before: Awaited<ReturnType<typeof readMediaDiagnostics>>["peers"] = [],
) {
  const { peers } = await readMediaDiagnostics(page);
  return peers.some(
    (peer) =>
      peer.current.connectionState === "connected" &&
      ["audio", "video"].every(
        (kind) =>
          peer.current.inbound.some(
            (track) =>
              track.kind === kind &&
              (track.packetsReceived ?? 0) >
                (before
                  .find((item) => item.id === peer.id)
                  ?.current.inbound.find((item) => item.id === track.id)?.packetsReceived ?? 0),
          ) &&
          peer.current.outbound.some(
            (track) => track.kind === kind && (track.packetsSent ?? 0) > 0,
          ),
      ) &&
      peer.current.inbound.some((track) => (track.framesDecoded ?? 0) > 0),
  );
}

test("initial join and rejoin establish bidirectional media without replacement sessions", async ({
  actors,
  client,
}) => {
  test.setTimeout(120_000);
  const channel = await meetingChannel(actors.sender, [actors.member]);
  const host = await client(actors.sender);
  const guest = await client(actors.member);
  for (const user of [host, guest]) {
    await user.page.context().grantPermissions(["camera", "microphone"]);
    await installMediaProbe(user.page);
  }
  await visit(host, channel.id);
  await visit(guest, channel.id);
  const hostMeeting = await openMeetingWindow(
    host.page,
    host.page.getByRole("button", { name: "Start video call", exact: true }),
  );
  await enablePreview(hostMeeting);
  const incomingWindow = guest.page.waitForEvent("popup");
  await hostMeeting.getByRole("button", { name: "Join meeting", exact: true }).click();
  await expect(hostMeeting.getByText("Waiting for someone to join", { exact: true })).toBeVisible();
  const guestMeeting = await incomingWindow;
  await expect(guestMeeting).toHaveURL(/[?&]ringId=/);
  const incomingURL = new URL(guestMeeting.url());
  expect(incomingURL.searchParams.get("ringId")).toBeTruthy();
  const joinedURL = new URL(incomingURL);
  joinedURL.searchParams.delete("ringId");
  const historyLength = await guestMeeting.evaluate(() => history.length);
  try {
    for (const path of ["initial", "rejoin"]) {
      if (path === "rejoin") await guestMeeting.reload();
      await enablePreview(guestMeeting);
      const hostBefore = (await readMediaDiagnostics(hostMeeting)).peers;
      const started = Date.now();
      await guestMeeting.getByRole("button", { name: "Join meeting", exact: true }).click();
      await expect(guestMeeting).toHaveURL((url) => !url.searchParams.has("ringId"));
      const currentURL = new URL(guestMeeting.url());
      expect(currentURL.pathname).toBe(joinedURL.pathname);
      expect(Object.fromEntries(currentURL.searchParams)).toEqual(
        Object.fromEntries(joinedURL.searchParams),
      );
      expect(await guestMeeting.evaluate(() => history.length)).toBe(historyLength);
      await expect
        .poll(
          async () =>
            (await mediaReady(hostMeeting, hostBefore)) && (await mediaReady(guestMeeting)),
          {
            timeout: 45_000,
            intervals: [100, 200, 500],
          },
        )
        .toBe(true);
      const elapsedMs = Date.now() - started;
      const diagnostics = await readMediaDiagnostics(guestMeeting);
      const sessions = diagnostics.api.filter(
        (event) =>
          Date.parse(event.at) >= started &&
          event.phase === "request" &&
          event.path.endsWith("/sessions/new"),
      ).length;
      await test.info().attach(`${path}-connection`, {
        body: JSON.stringify({ startedAt: started, elapsedMs, sessions, diagnostics }),
        contentType: "application/json",
      });
      expect(sessions, "A join needs only one media session, not stall-driven replacements").toBe(
        1,
      );
    }
  } finally {
    await test.info().attach("connection-diagnostics", {
      body: JSON.stringify({
        host: await readMediaDiagnostics(hostMeeting),
        guest: await readMediaDiagnostics(guestMeeting),
      }),
      contentType: "application/json",
    });
  }
});
