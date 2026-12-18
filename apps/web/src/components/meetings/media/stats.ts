import type { MeetingDirection } from "@substrate/contracts/meetings";

import type { AudioEnergySample, MediaSource } from "./types";

type ConnectionQuality = "healthy" | "tolerable" | "unhealthy" | "bad";
type MediaDirection = Exclude<MeetingDirection, "duplex">;

export interface MediaStatsBinding {
  trackId: string;
  direction: MediaDirection;
  source: MediaSource;
  participantId?: string;
  expected: boolean;
  muted: boolean;
}
interface MediaTrackMetrics {
  trackId: string;
  direction: MediaDirection;
  source: MediaSource;
  participantId?: string;
  bytes: number;
  bitrate?: number;
  packetLoss?: number;
  jitterMs?: number;
  codec?: string;
  width?: number;
  height?: number;
  framesPerSecond?: number;
}
export interface MeetingMediaMetrics {
  tracks: MediaTrackMetrics[];
  inboundBitrate?: number;
  outboundBitrate?: number;
  roundTripTimeMs?: number;
  availableOutgoingBitrate?: number;
  relayed?: boolean;
  quality?: ConnectionQuality;
}
interface MediaStat {
  id: string;
  type?: string;
  kind?: string;
  timestamp?: number;
  trackIdentifier?: string;
  mediaSourceId?: string;
  codecId?: string;
  localId?: string;
  selectedCandidatePairId?: string;
  localCandidateId?: string;
  candidateType?: string;
  mimeType?: string;
  bytesSent?: number;
  bytesReceived?: number;
  packetsSent?: number;
  packetsReceived?: number;
  packetsLost?: number;
  jitter?: number;
  currentRoundTripTime?: number;
  availableOutgoingBitrate?: number;
  frameWidth?: number;
  frameHeight?: number;
  framesPerSecond?: number;
  totalAudioEnergy?: number;
  totalSamplesDuration?: number;
}
interface Previous {
  at: number;
  sampledAt: number;
  bytes: number;
  packets?: number;
  lost?: number;
  progressedAt: number;
}

const finite = (v?: number) => (v !== undefined && Number.isFinite(v) ? v : undefined);
const delta = (next?: number, prev?: number) =>
  next !== undefined && prev !== undefined && next >= prev ? next - prev : undefined;
const sumBitrate = (tracks: MediaTrackMetrics[], dir: MediaDirection) => {
  const rates = tracks.filter((t) => t.direction === dir && t.bitrate !== undefined);
  return rates.length ? rates.reduce((sum, t) => sum + t.bitrate!, 0) : undefined;
};

/** Extracts finite audio energy counters for matching send (`media-source`) or receive (`inbound-rtp`) stats. */
export function collectAudioEnergy(
  report: RTCStatsReport,
  direction: MediaDirection,
  matchTrack: (trackId: string | undefined) => boolean,
): AudioEnergySample[] {
  const expectedType = direction === "send" ? "media-source" : "inbound-rtp";
  const entries: AudioEnergySample[] = [];
  report.forEach((stat: MediaStat) => {
    if (stat.type !== expectedType || (stat.kind && stat.kind !== "audio")) return;
    if (!matchTrack(stat.trackIdentifier)) return;
    const energy = finite(stat.totalAudioEnergy);
    const duration = finite(stat.totalSamplesDuration);
    if (energy !== undefined && duration !== undefined)
      entries.push({ id: `${direction}:${stat.id}`, energy, duration });
  });
  return entries;
}

/** Computes interval RMS amplitude from two cumulative WebRTC audio energy samples, or `null` on rollback. */
export function intervalAudioRms(
  prevEnergy: number,
  prevDuration: number,
  nextEnergy: number,
  nextDuration: number,
): number | null {
  const energyDelta = delta(nextEnergy, prevEnergy);
  const durationDelta = delta(nextDuration, prevDuration);
  if (energyDelta === undefined || durationDelta === undefined) return null;
  if (!durationDelta || !energyDelta) return 0;
  return finite(Math.sqrt(energyDelta / durationDelta)) ?? 0;
}

/** Keeps only the previous counters of live tracks, never raw reports, SDP or candidate addresses. */
export class MeetingMediaStats {
  private previous = new Map<string, Previous>();
  private poorIntervals = 0;

  sample(report: RTCStatsReport, bindings: MediaStatsBinding[], now: number) {
    const stats = new Map<string, MediaStat>();
    const remoteInbound = new Map<string, MediaStat>();
    let selectedPairId: string | undefined;
    report.forEach((stat: MediaStat) => {
      stats.set(stat.id, stat);
      if (stat.type === "remote-inbound-rtp" && stat.localId) remoteInbound.set(stat.localId, stat);
      if (stat.type === "transport" && stat.selectedCandidatePairId)
        selectedPairId ??= stat.selectedCandidatePairId;
    });
    const next = new Map<string, Previous>();
    const tracks: MediaTrackMetrics[] = [];
    const stalled: MediaStatsBinding[] = [];
    for (const stat of stats.values()) {
      if (stat.type !== "inbound-rtp" && stat.type !== "outbound-rtp") continue;
      const direction: MediaDirection = stat.type === "inbound-rtp" ? "receive" : "send";
      const trackId =
        stat.trackIdentifier ??
        (stat.mediaSourceId ? stats.get(stat.mediaSourceId)?.trackIdentifier : undefined);
      const binding = bindings.find((b) => b.trackId === trackId && b.direction === direction);
      if (!binding) continue;
      const bytes = finite(direction === "receive" ? stat.bytesReceived : stat.bytesSent);
      if (bytes === undefined) continue;
      const key = `${binding.trackId}:${stat.id}`;
      const before = this.previous.get(key);
      const at = finite(stat.timestamp) ?? now;
      const continuous = before !== undefined && now - before.sampledAt <= 10_000 && at > before.at;
      const byteDelta = continuous ? delta(bytes, before.bytes) : undefined;
      const progressed = !continuous || byteDelta === undefined || byteDelta > 0;
      const progressedAt = progressed || !binding.expected ? now : before.progressedAt;
      if (
        binding.expected &&
        (binding.source === "microphone" || binding.muted) &&
        now - progressedAt >= 30_000
      )
        stalled.push(binding);
      const feedback = direction === "receive" ? stat : remoteInbound.get(stat.id);
      const packets = finite(direction === "receive" ? stat.packetsReceived : stat.packetsSent);
      const lost = finite(feedback?.packetsLost);
      const packetDelta = continuous ? delta(packets, before.packets) : undefined;
      const lostDelta = continuous ? delta(lost, before.lost) : undefined;
      const denom =
        packetDelta !== undefined && lostDelta !== undefined
          ? packetDelta + (direction === "receive" ? lostDelta : 0)
          : 0;
      const jitter = finite(feedback?.jitter);
      tracks.push({
        trackId: binding.trackId,
        direction,
        source: binding.source,
        participantId: binding.participantId,
        bytes,
        bitrate:
          byteDelta !== undefined && before ? (byteDelta * 8_000) / (at - before.at) : undefined,
        packetLoss: denom > 0 ? Math.min(1, lostDelta! / denom) : undefined,
        jitterMs: jitter !== undefined ? jitter * 1_000 : undefined,
        codec: stat.codecId ? stats.get(stat.codecId)?.mimeType : undefined,
        width: finite(stat.frameWidth),
        height: finite(stat.frameHeight),
        framesPerSecond: finite(stat.framesPerSecond),
      });
      next.set(key, { at, sampledAt: now, bytes, packets, lost, progressedAt });
    }
    this.previous = next;
    const pair = selectedPairId ? stats.get(selectedPairId) : undefined;
    const candidate = pair?.localCandidateId ? stats.get(pair.localCandidateId) : undefined;
    const rtt = finite(pair?.currentRoundTripTime);
    const losses = tracks.flatMap((t) => (t.packetLoss === undefined ? [] : [t.packetLoss]));
    const loss = losses.length ? Math.max(...losses) : undefined;
    this.poorIntervals = loss !== undefined && loss > 0.03 ? this.poorIntervals + 1 : 0;
    let quality: ConnectionQuality | undefined;
    if (loss !== undefined) {
      quality = loss > 0.01 ? "tolerable" : "healthy";
      if (this.poorIntervals >= 3) quality = loss > 0.05 ? "bad" : "unhealthy";
    }
    return {
      metrics: {
        tracks,
        inboundBitrate: sumBitrate(tracks, "receive"),
        outboundBitrate: sumBitrate(tracks, "send"),
        roundTripTimeMs: rtt !== undefined ? rtt * 1_000 : undefined,
        availableOutgoingBitrate: finite(pair?.availableOutgoingBitrate),
        relayed: candidate?.candidateType ? candidate.candidateType === "relay" : undefined,
        quality,
      } satisfies MeetingMediaMetrics,
      stalled,
    };
  }
}
