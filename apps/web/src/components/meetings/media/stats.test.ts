import { MeetingMediaStats, type MediaStatsBinding } from "./stats";
import { expect, test } from "bun:test";

const microphone: MediaStatsBinding = {
  trackId: "microphone",
  direction: "receive",
  source: "microphone",
  participantId: "other",
  expected: true,
  muted: false,
};
function report(at: number, bytes = 1_000, received?: number, lost?: number): RTCStatsReport {
  return new Map([
    [
      "audio",
      {
        id: "audio",
        type: "inbound-rtp",
        timestamp: at,
        trackIdentifier: "microphone",
        bytesReceived: bytes,
        packetsReceived: received,
        packetsLost: lost,
      },
    ],
  ]);
}

test("media metrics use interval loss and byte deltas, not lifetime averages", () => {
  const stats = new MeetingMediaStats();
  stats.sample(report(0, 1_000, 1_000, 100), [microphone], 0);
  const { metrics } = stats.sample(report(5_000, 11_000, 1_090, 110), [microphone], 5_000);
  expect(metrics.tracks[0]).toMatchObject({
    source: "microphone",
    participantId: "other",
    bitrate: 16_000,
    packetLoss: 0.1,
  });
  expect(metrics.inboundBitrate).toBe(16_000);
  expect(metrics.outboundBitrate).toBeUndefined();
});

test("missing stats and reset counters remain unknown instead of becoming healthy or negative", () => {
  const stats = new MeetingMediaStats();
  stats.sample(report(0, 1_000, 100, 10), [microphone], 0);
  const reset = stats.sample(report(5_000, 10, 1, 0), [microphone], 5_000);
  expect(reset.metrics.inboundBitrate).toBeUndefined();
  expect(reset.metrics.quality).toBeUndefined();
  const missing = stats.sample(new Map<string, never>(), [microphone], 10_000);
  expect(missing.metrics.tracks).toEqual([]);
  expect(missing.metrics.quality).toBeUndefined();
  const restored = stats.sample(report(15_000, 2_000), [microphone], 15_000);
  expect(restored.metrics.inboundBitrate).toBeUndefined();
  expect(restored.stalled).toEqual([]);
});

test("static screen content, muted audio and sampling gaps do not cause false stall recovery", () => {
  for (const binding of [
    { ...microphone, source: "screen" as const },
    { ...microphone, expected: false },
  ]) {
    const stats = new MeetingMediaStats();
    for (let at = 0; at <= 60_000; at += 5_000)
      expect(stats.sample(report(at), [binding], at).stalled).toEqual([]);
  }
  const stats = new MeetingMediaStats();
  stats.sample(report(0), [microphone], 0);
  expect(stats.sample(report(60_000), [microphone], 60_000).stalled).toEqual([]);
});

test("relay diagnostics follow the selected candidate pair and never expose addresses", () => {
  const stats = new MeetingMediaStats();
  const { metrics } = stats.sample(
    new Map([
      ["transport", { id: "transport", type: "transport", selectedCandidatePairId: "pair" }],
      [
        "pair",
        {
          id: "pair",
          type: "candidate-pair",
          localCandidateId: "relay",
          currentRoundTripTime: 0.08,
          availableOutgoingBitrate: 1_000_000,
        },
      ],
      [
        "relay",
        {
          id: "relay",
          type: "local-candidate",
          candidateType: "relay",
          address: "private-address",
        },
      ],
    ]),
    [],
    0,
  );
  expect(metrics).toMatchObject({
    relayed: true,
    roundTripTimeMs: 80,
    availableOutgoingBitrate: 1_000_000,
  });
  expect(JSON.stringify(metrics)).not.toContain("private-address");
});
