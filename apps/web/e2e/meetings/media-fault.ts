import { expect, type Page } from "@playwright/test";

/** Authenticated fault injection is restricted to the local test relay. */
export async function injectLocalFault(page: Page, peerId: number, fault: "close" | "fail-next") {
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
