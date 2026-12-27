import { isolateContext } from "../test-support/fixtures";
import type { BrowserContext, Page } from "@playwright/test";
import { z } from "zod";

type ProbedWindow = Window & { __meetingPeers?: RTCPeerConnection[] };
type ScreenWindow = Window & { __meetingScreenSize?: { width: number; height: number } };
type OutboundCounters = Pick<
  RTCOutboundRtpStreamStats,
  "id" | "kind" | "packetsSent" | "bytesSent" | "framesEncoded" | "framesSent"
>;
type InboundCounters = Pick<
  RTCInboundRtpStreamStats,
  | "id"
  | "kind"
  | "packetsReceived"
  | "bytesReceived"
  | "packetsLost"
  | "framesReceived"
  | "framesDecoded"
  | "keyFramesDecoded"
  | "jitter"
>;
type CandidatePairCounters = Pick<
  RTCIceCandidatePairStats,
  | "id"
  | "state"
  | "nominated"
  | "bytesSent"
  | "bytesReceived"
  | "currentRoundTripTime"
  | "totalRoundTripTime"
  | "requestsSent"
  | "responsesReceived"
>;
type PeerSnapshot = {
  at: string;
  signalingState: RTCSignalingState;
  iceGatheringState: RTCIceGatheringState;
  iceConnectionState: RTCIceConnectionState;
  connectionState: RTCPeerConnectionState;
  outbound: OutboundCounters[];
  inbound: InboundCounters[];
  candidatePairs: CandidatePairCounters[];
  statsUnavailable?: boolean;
};
type PeerDiagnostic = {
  id: number;
  current: PeerSnapshot;
  lastBeforeClose: PeerSnapshot | null;
  events: { event: string; state: PeerSnapshot }[];
};
type DiagnosticWindow = Window & {
  __meetingDiagnostics?: () => Promise<PeerDiagnostic[]>;
};
type MeetingApiEvent = {
  at: string;
  phase: "request" | "response" | "failed";
  method: string;
  path: string;
  status?: number;
  error?: { code: string; message: string };
};
const publicApiFailure = z.object({
  success: z.literal(false),
  error: z.object({ code: z.string().max(80), message: z.string().max(512) }),
});
const sdkFailure = z
  .object({
    errorCode: z.string().max(80),
    errorDescription: z.string().max(512),
  })
  .transform((failure) => ({
    error: { code: failure.errorCode, message: failure.errorDescription },
  }));
const meetingApiTimelines = new WeakMap<BrowserContext, MeetingApiEvent[]>();

/**
 * Test-only observation of real browser peers. Does not alter signaling or RTP. It covers every
 * page in the context, because the call runs in the meeting window that the workspace page opens.
 */
export async function installMediaProbe(page: Page) {
  isolateContext(page);
  const context = page.context();
  const timeline: MeetingApiEvent[] = [];
  meetingApiTimelines.set(context, timeline);
  context.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/v1/meetings"))
      timeline.push({
        at: new Date().toISOString(),
        phase: "request",
        method: request.method(),
        path,
      });
  });
  context.on("response", async (response) => {
    const path = new URL(response.url()).pathname;
    if (path.startsWith("/api/v1/meetings")) {
      const event: MeetingApiEvent = {
        at: new Date().toISOString(),
        phase: "response",
        method: response.request().method(),
        path,
        status: response.status(),
      };
      timeline.push(event);
      if (!response.ok()) {
        try {
          const failure = z.union([publicApiFailure, sdkFailure]).safeParse(await response.json());
          if (failure.success) event.error = failure.data.error;
        } catch {
          // A proxy or route-level failure may have no application error envelope.
        }
      }
    }
  });
  context.on("requestfailed", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/v1/meetings"))
      timeline.push({
        at: new Date().toISOString(),
        phase: "failed",
        method: request.method(),
        path,
      });
  });
  await context.addInitScript(() => {
    const records: PeerDiagnostic[] = [];
    const closingSamples: Promise<void>[] = [];
    const peers: RTCPeerConnection[] = [];
    const state = (peer: RTCPeerConnection, previous?: PeerSnapshot): PeerSnapshot => ({
      at: new Date().toISOString(),
      signalingState: peer.signalingState,
      iceGatheringState: peer.iceGatheringState,
      iceConnectionState: peer.iceConnectionState,
      connectionState: peer.connectionState,
      outbound: previous?.outbound ?? [],
      inbound: previous?.inbound ?? [],
      candidatePairs: previous?.candidatePairs ?? [],
    });
    // Whitelist numeric/boolean counters. Never serialize SDP, ICE URLs, candidate addresses,
    // certificates, credentials, full request/response bodies, or browser console messages.
    const sample = async (peer: RTCPeerConnection, record: PeerDiagnostic, closing = false) => {
      const snapshot = state(peer, record.current);
      try {
        const report = await peer.getStats();
        snapshot.outbound = [];
        snapshot.inbound = [];
        snapshot.candidatePairs = [];
        report.forEach((stat: RTCStats) => {
          if (stat.type === "outbound-rtp") {
            // SAFETY: The browser's standardized stats discriminator identifies this RTP record.
            const outbound = stat as RTCOutboundRtpStreamStats;
            snapshot.outbound.push({
              id: outbound.id,
              kind: outbound.kind,
              packetsSent: outbound.packetsSent,
              bytesSent: outbound.bytesSent,
              framesEncoded: outbound.framesEncoded,
              framesSent: outbound.framesSent,
            });
          }
          if (stat.type === "inbound-rtp") {
            // SAFETY: The browser's standardized stats discriminator identifies this RTP record.
            const inbound = stat as RTCInboundRtpStreamStats;
            snapshot.inbound.push({
              id: inbound.id,
              kind: inbound.kind,
              packetsReceived: inbound.packetsReceived,
              bytesReceived: inbound.bytesReceived,
              packetsLost: inbound.packetsLost,
              framesReceived: inbound.framesReceived,
              framesDecoded: inbound.framesDecoded,
              keyFramesDecoded: inbound.keyFramesDecoded,
              jitter: inbound.jitter,
            });
          }
          if (stat.type === "candidate-pair") {
            // SAFETY: The browser's standardized stats discriminator identifies this ICE pair.
            const pair = stat as RTCIceCandidatePairStats;
            snapshot.candidatePairs.push({
              id: pair.id,
              state: pair.state,
              nominated: pair.nominated,
              bytesSent: pair.bytesSent,
              bytesReceived: pair.bytesReceived,
              currentRoundTripTime: pair.currentRoundTripTime,
              totalRoundTripTime: pair.totalRoundTripTime,
              requestsSent: pair.requestsSent,
              responsesReceived: pair.responsesReceived,
            });
          }
        });
      } catch {
        snapshot.statsUnavailable = true;
      }
      if (closing) record.lastBeforeClose = snapshot;
      else if (peer.connectionState !== "closed") record.current = snapshot;
    };
    Object.defineProperty(window, "__meetingPeers", { value: peers });
    Object.defineProperty(window, "__meetingDiagnostics", {
      value: async () => {
        await Promise.all([
          ...closingSamples,
          ...peers.map((peer, index) =>
            peer.connectionState === "closed" ? undefined : sample(peer, records[index]!),
          ),
        ]);
        return records;
      },
    });
    const NativePeer = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends NativePeer {
      constructor(...args: ConstructorParameters<typeof RTCPeerConnection>) {
        super(...args);
        peers.push(this);
        const record: PeerDiagnostic = {
          id: peers.length,
          current: state(this),
          lastBeforeClose: null,
          events: [],
        };
        records.push(record);
        for (const event of [
          "signalingstatechange",
          "icegatheringstatechange",
          "iceconnectionstatechange",
          "connectionstatechange",
        ]) {
          this.addEventListener(event, () => {
            record.current = state(this, record.current);
            record.events.push({ event, state: record.current });
            if (this.connectionState !== "closed") void sample(this, record);
          });
        }
        const timer = window.setInterval(() => {
          void sample(this, record);
        }, 500);
        const close = this.close.bind(this);
        this.close = () => {
          window.clearInterval(timer);
          record.lastBeforeClose = state(this, record.current);
          // Start stats collection before closing, without delaying the real close.
          closingSamples.push(sample(this, record, true));
          close();
          record.current = state(this, record.current);
        };
      }
    };
  });
}

export async function readMediaDiagnostics(page: Page) {
  const api = [...(meetingApiTimelines.get(page.context()) ?? [])];
  try {
    const peers = await page.evaluate(() => {
      const diagnosticWindow: DiagnosticWindow = window;
      if (!diagnosticWindow.__meetingDiagnostics)
        throw new Error("Meeting media diagnostics are not installed.");
      return diagnosticWindow.__meetingDiagnostics();
    });
    return { api, peers };
  } catch {
    return { api, peers: [], probeUnavailable: true };
  }
}

export async function readMediaProbe(page: Page) {
  return page.evaluate(async () => {
    const totals = {
      peers: 0,
      connected: 0,
      outboundPackets: 0,
      inboundAudioPackets: 0,
      inboundVideoPackets: 0,
      inboundVideoFrames: 0,
      decodedVideoStreams: 0,
    };
    const probeWindow: ProbedWindow = window;
    if (!probeWindow.__meetingPeers) throw new Error("Meeting media probe is not installed.");
    const peers = probeWindow.__meetingPeers;
    totals.peers = peers.length;
    for (const peer of peers) {
      if (peer.connectionState === "connected") totals.connected++;
      if (peer.connectionState === "closed") continue;
      const report = await peer.getStats();
      report.forEach((stat) => {
        if (stat.type === "outbound-rtp") totals.outboundPackets += stat.packetsSent ?? 0;
        if (stat.type === "inbound-rtp" && stat.kind === "audio")
          totals.inboundAudioPackets += stat.packetsReceived ?? 0;
        if (stat.type === "inbound-rtp" && stat.kind === "video") {
          totals.inboundVideoPackets += stat.packetsReceived ?? 0;
          totals.inboundVideoFrames += stat.framesDecoded ?? 0;
          if (stat.framesDecoded > 0) totals.decodedVideoStreams++;
        }
      });
    }
    return totals;
  });
}

/** Synthetic screen input only; the application still publishes it over real WebRTC. */
export async function installSyntheticScreen(page: Page) {
  isolateContext(page);
  await page.context().addInitScript(() => {
    const screenWindow: ScreenWindow = window;
    screenWindow.__meetingScreenSize = { width: 1280, height: 720 };
    navigator.mediaDevices.getDisplayMedia = async () => {
      const canvas = document.createElement("canvas");
      const size = screenWindow.__meetingScreenSize ?? { width: 1280, height: 720 };
      canvas.width = size.width;
      canvas.height = size.height;
      const context = canvas.getContext("2d")!;
      let frame = 0;
      const draw = () => {
        context.fillStyle = "#182439";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.fillStyle = "#ffffff";
        context.font = "40px sans-serif";
        context.fillText("Synthetic screen · real WebRTC transport", 60, 100);
        context.fillStyle = "#7199e8";
        context.fillRect(60 + (frame++ % 100), 180, 400, 240);
      };
      draw();
      const stream = canvas.captureStream(10);
      const timer = window.setInterval(draw, 100);
      const track = stream.getVideoTracks()[0]!;
      const stop = track.stop.bind(track);
      track.stop = () => {
        window.clearInterval(timer);
        stop();
      };
      track.addEventListener("ended", () => window.clearInterval(timer), { once: true });
      return stream;
    };
  });
}

export async function usePortraitScreen(page: Page) {
  await page.evaluate(() => {
    const screenWindow: ScreenWindow = window;
    screenWindow.__meetingScreenSize = { width: 720, height: 1280 };
  });
}
