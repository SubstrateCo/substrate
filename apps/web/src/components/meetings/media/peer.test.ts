import { applyExchange, localDescription, withOpusDtx } from "./peer";
import type { MediaDescription } from "./types";
import { afterEach, expect, jest, test } from "bun:test";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}

const candidate = "a=candidate:1 1 udp 2122260223 192.0.2.10 5000 typ host\r\n";

function browserPeer(peer: Pick<RTCPeerConnection, "connectionState" | "addEventListener">) {
  // SAFETY: Peer implements the state, SDP and event methods used by peer.ts.
  return peer as RTCPeerConnection;
}

class Peer extends EventTarget {
  connectionState: RTCPeerConnectionState = "new";
  iceConnectionState: RTCIceConnectionState = "new";
  iceGatheringState: RTCIceGatheringState = "gathering";
  signalingState: RTCSignalingState = "have-local-offer";
  localDescription: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;
  sdp = `v=0\r\na=ice-pwd:private-test-secret\r\n${candidate}`;
  gatheringWait = deferred();
  connectionWait = deferred();

  override addEventListener(
    type: "icegatheringstatechange" | "connectionstatechange" | "iceconnectionstatechange",
    callback: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ) {
    super.addEventListener(type, callback, options);
    if (type === "icegatheringstatechange") this.gatheringWait.resolve();
    if (type === "connectionstatechange") this.connectionWait.resolve();
  }
  async createOffer(): Promise<RTCSessionDescriptionInit> {
    return { type: "offer", sdp: this.sdp };
  }
  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    return { type: "answer", sdp: this.sdp };
  }
  async setLocalDescription(description: RTCSessionDescriptionInit) {
    this.localDescription = description;
  }
  async setRemoteDescription(description: RTCSessionDescriptionInit) {
    this.remoteDescription = description;
  }
  asPeer() {
    return browserPeer(this);
  }
}

afterEach(() => jest.useRealTimers());

test.each(["\r\n", "\n"])("Opus DTX preserves other codecs and %j line endings", (newline) => {
  const lines = [
    "v=0",
    "a=rtpmap:111 opus/48000/2",
    "a=fmtp:111 minptime=10;useinbandfec=1",
    "a=rtpmap:112 opus/48000",
    "a=rtpmap:96 VP8/90000",
    "a=fmtp:96 max-fs=12288",
    "a=rtpmap:97 rtx/90000",
    "a=fmtp:97 apt=96",
    "",
  ];
  const expected = [...lines];
  expected[2] += ";usedtx=1";
  expect(withOpusDtx(lines.join(newline))).toBe(expected.join(newline));
  expect(withOpusDtx(expected.join(newline))).toBe(expected.join(newline));
});

test.each(["answer", "offer"] as const)(
  "Opus DTX is opt-in for a remote %s and leaves the local SDP unchanged",
  async (type) => {
    const sdp = "v=0\r\na=rtpmap:111 opus/48000/2\r\na=fmtp:111 minptime=10\r\n";
    for (const opusDtx of [false, true]) {
      const peer = new Peer();
      peer.connectionState = "connected";
      peer.iceGatheringState = "complete";
      let submitted: MediaDescription | undefined;
      await applyExchange(
        peer.asPeer(),
        "connection",
        { sessionDescription: { type, sdp } },
        {
          renegotiate: async (_id, answer) => {
            submitted = answer;
            return {};
          },
        },
        () => true,
        opusDtx ? { opusDtx: true } : undefined,
      );
      expect(peer.remoteDescription).toEqual({
        type,
        sdp: opusDtx ? sdp.replace("minptime=10", "minptime=10;usedtx=1") : sdp,
      });
      if (type === "offer") expect(submitted).toEqual({ type: "answer", sdp: peer.sdp });
    }
  },
);

test("bounded ICE gathering keeps usable candidates when an unavailable STUN server delays completion", async () => {
  jest.useFakeTimers();
  const peer = new Peer();
  const gathering = localDescription(peer.asPeer(), "offer");
  await peer.gatheringWait.promise;
  jest.advanceTimersByTime(10_000);
  const description = await gathering;
  expect(description).toEqual({ type: "offer", sdp: peer.sdp });
  expect(peer.iceGatheringState).toBe("gathering");
});

test("candidate-free gathering timeout identifies its phase and state without disclosing SDP", async () => {
  jest.useFakeTimers();
  const peer = new Peer();
  peer.sdp = "v=0\r\na=ice-pwd:private-test-secret\r\n";
  const result = localDescription(peer.asPeer(), "answer").catch((error: Error) => error);
  await peer.gatheringWait.promise;
  jest.advanceTimersByTime(10_000);
  const error = await result;
  if (!(error instanceof Error)) throw new Error("Expected gathering to fail.");
  expect(error.message).toContain("gathering ICE candidates for local answer");
  expect(error.message).toContain("gathering=gathering");
  expect(error.message).toContain("local candidates=0");
  expect(error.message).not.toContain("private-test-secret");
});

test("transport timeout is distinct from gathering and reports candidate types without addresses", async () => {
  jest.useFakeTimers();
  const peer = new Peer();
  peer.iceGatheringState = "complete";
  peer.localDescription = { type: "offer", sdp: peer.sdp };
  const result = applyExchange(
    peer.asPeer(),
    "connection",
    { sessionDescription: { type: "answer", sdp: `v=0\r\n${candidate}` } },
    { renegotiate: async () => ({}) },
    () => true,
  ).catch((error: Error) => error);
  await peer.connectionWait.promise;
  jest.advanceTimersByTime(10_000);
  const error = await result;
  if (!(error instanceof Error)) throw new Error("Expected transport to fail.");
  expect(error.message).toContain("connecting to the SFU after remote answer");
  expect(error.message).toContain("ICE=new");
  expect(error.message).toContain("local candidates=1 (host=1");
  expect(error.message).not.toContain("192.0.2.10");
  expect(error.message).not.toContain("private-test-secret");
});

test("transport timeout distinguishes submitted candidates from candidates gathered later", async () => {
  jest.useFakeTimers();
  const peer = new Peer();
  const submitted = { type: "offer" as const, sdp: `v=0\r\n${candidate}` };
  peer.localDescription = { ...submitted, sdp: submitted.sdp + candidate };
  const result = applyExchange(
    peer.asPeer(),
    "connection",
    { sessionDescription: { type: "answer", sdp: `v=0\r\n${candidate}` } },
    { renegotiate: async () => ({}) },
    () => true,
    { localDescription: submitted },
  ).catch((error: Error) => error);
  await peer.connectionWait.promise;
  jest.advanceTimersByTime(10_000);
  const error = await result;
  if (!(error instanceof Error)) throw new Error("Expected transport to fail.");
  expect(error.message).toContain("local candidates=2");
  expect(error.message).toContain("submitted local candidates=1");
  expect(error.message).not.toContain("192.0.2.10");
});

test("an SFU offer is answered through signaling before waiting for transport connectivity", async () => {
  const peer = new Peer();
  peer.iceGatheringState = "complete";
  let submitted: MediaDescription | undefined;
  let disconnectedAtSubmission = false;
  await applyExchange(
    peer.asPeer(),
    "connection",
    {
      sessionDescription: { type: "offer", sdp: `v=0\r\n${candidate}` },
      requiresImmediateRenegotiation: true,
    },
    {
      renegotiate: async (_id, answer) => {
        submitted = answer;
        disconnectedAtSubmission = peer.connectionState === "new";
        peer.connectionState = "connected";
        return {};
      },
    },
    () => true,
  );
  expect(submitted).toEqual({ type: "answer", sdp: peer.sdp });
  expect(disconnectedAtSubmission).toBe(true);
});
