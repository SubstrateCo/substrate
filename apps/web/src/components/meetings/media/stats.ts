import type { MeetingDirection } from "@substrate/contracts/meetings";

import type { AudioEnergySample, MediaSource } from "./types";

type ConnectionQuality = "healthy" | "tolerable" | "unhealthy" | "bad";
export interface MediaStatsBinding {
  trackId: string;
  direction: Exclude<MeetingDirection, "duplex">;
  source: MediaSource;
  participantId?: string;
  expected: boolean;
  muted: boolean;
}
interface MediaTrackMetrics {
  trackId: string;
  direction: MediaStatsBinding["direction"];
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
  type: string;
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
}
interface Previous {
  at: number;
  sampledAt: number;
  bytes: number;
  packets?: number;
  lost?: number;
  progressedAt: number;
}
function finite(value: number | undefined) {
  return value !== undefined && Number.isFinite(value) ? value : undefined;
}
function delta(value: number | undefined, previous: number | undefined) {
  return value !== undefined && previous !== undefined && value >= previous
    ? value - previous
    : undefined;
}
function total(tracks: MediaTrackMetrics[], direction: MediaTrackMetrics["direction"]) {
  const rates = tracks
    .filter((track) => track.direction === direction)
    .flatMap((track) => (track.bitrate === undefined ? [] : [track.bitrate]));
  return rates.length ? rates.reduce((sum, rate) => sum + rate, 0) : undefined;
}

interface AudioEnergyStat {
  id: string;
  type?: string;
  kind?: string;
  trackIdentifier?: string;
  totalAudioEnergy?: number;
  totalSamplesDuration?: number;
}

/** Extracts finite audio energy counters for matching send (`media-source`) or receive (`inbound-rtp`) stats. */
export function collectAudioEnergy(
  report: RTCStatsReport,
  direction: "send" | "receive",
  matchTrack: (trackId: string | undefined) => boolean,
): AudioEnergySample[] {
  const expectedType = direction === "send" ? "media-source" : "inbound-rtp";
  const entries: AudioEnergySample[] = [];
  report.forEach((stat: AudioEnergyStat) => {
    if (stat.type !== expectedType) return;
    if (stat.kind && stat.kind !== "audio") return;
    if (!matchTrack(stat.trackIdentifier)) return;
    const energy = finite(stat.totalAudioEnergy);
    const duration = finite(stat.totalSamplesDuration);
    if (energy === undefined || duration === undefined) return;
    entries.push({ id: `${direction}:${stat.id}`, energy, duration });
  });
  return entries;
}

/**
 * Computes interval RMS amplitude from two cumulative WebRTC audio energy samples.
 * Returns `null` on counter rollback so callers can reset their baseline.
 */
export function intervalAudioRms(
  prevEnergy: number,
  prevDuration: number,
  nextEnergy: number,
  nextDuration: number,
): number | null {
  const energyDelta = delta(nextEnergy, prevEnergy);
  const durationDelta = delta(nextDuration, prevDuration);
  if (energyDelta === undefined || durationDelta === undefined) return null;
  if (durationDelta === 0 || energyDelta === 0) return 0;
  return finite(Math.sqrt(energyDelta / durationDelta)) ?? 0;
}

/** Keeps only the previous counters of live tracks, never raw reports, SDP or candidate addresses. */
export class MeetingMediaStats {
  private previous = new Map<string, Previous>();
  private poorIntervals = 0;
  sample(report: RTCStatsReport, bindings: MediaStatsBinding[], now: number) {
    const stats = new Map<string, MediaStat>();
    report.forEach((stat: MediaStat) => stats.set(stat.id, stat));
    const next = new Map<string, Previous>();
    const tracks: MediaTrackMetrics[] = [];
    const stalled: MediaStatsBinding[] = [];
    for (const stat of stats.values()) {
      if (stat.type !== "inbound-rtp" && stat.type !== "outbound-rtp") continue;
      const direction = stat.type === "inbound-rtp" ? "receive" : "send";
      const source = stat.mediaSourceId ? stats.get(stat.mediaSourceId) : undefined;
      const trackId = stat.trackIdentifier ?? source?.trackIdentifier;
      const binding = bindings.find(
        (item) => item.trackId === trackId && item.direction === direction,
      );
      if (!binding) continue;
      const bytes = finite(direction === "receive" ? stat.bytesReceived : stat.bytesSent);
      if (bytes === undefined) continue;
      const key = `${binding.trackId}:${stat.id}`;
      const before = this.previous.get(key);
      const at = finite(stat.timestamp) ?? now;
      const continuous = before && now - before.sampledAt <= 10_000 && at > before.at;
      const byteDelta = continuous ? delta(bytes, before.bytes) : undefined;
      const progressedAt =
        !continuous || byteDelta === undefined || byteDelta > 0 || !binding.expected
          ? now
          : before.progressedAt;
      // Static video may send no new frames. Audio silence still has RTP keepalive/comfort packets.
      if (
        binding.expected &&
        (binding.source === "microphone" || binding.muted) &&
        now - progressedAt >= 30_000
      )
        stalled.push(binding);
      const feedback =
        direction === "receive"
          ? stat
          : [...stats.values()].find(
              (entry) => entry.type === "remote-inbound-rtp" && entry.localId === stat.id,
            );
      const packets = finite(direction === "receive" ? stat.packetsReceived : stat.packetsSent);
      const lost = finite(feedback?.packetsLost);
      const packetDelta = continuous ? delta(packets, before.packets) : undefined;
      const lostDelta = continuous ? delta(lost, before.lost) : undefined;
      const denominator =
        packetDelta === undefined || lostDelta === undefined
          ? 0
          : packetDelta + (direction === "receive" ? lostDelta : 0);
      tracks.push({
        trackId: binding.trackId,
        direction,
        source: binding.source,
        participantId: binding.participantId,
        bytes,
        bitrate:
          byteDelta === undefined || !before ? undefined : (byteDelta * 8_000) / (at - before.at),
        packetLoss: denominator > 0 ? Math.min(1, lostDelta! / denominator) : undefined,
        jitterMs: finite(feedback?.jitter) === undefined ? undefined : feedback!.jitter! * 1_000,
        codec: stat.codecId ? stats.get(stat.codecId)?.mimeType : undefined,
        width: finite(stat.frameWidth),
        height: finite(stat.frameHeight),
        framesPerSecond: finite(stat.framesPerSecond),
      });
      next.set(key, { at, sampledAt: now, bytes, packets, lost, progressedAt });
    }
    this.previous = next;
    const transport = [...stats.values()].find(
      (stat) => stat.type === "transport" && stat.selectedCandidatePairId,
    );
    const pair = transport?.selectedCandidatePairId
      ? stats.get(transport.selectedCandidatePairId)
      : undefined;
    const candidate = pair?.localCandidateId ? stats.get(pair.localCandidateId) : undefined;
    const losses = tracks.flatMap((track) =>
      track.packetLoss === undefined ? [] : [track.packetLoss],
    );
    const loss = losses.length ? Math.max(...losses) : undefined;
    this.poorIntervals = loss !== undefined && loss > 0.03 ? this.poorIntervals + 1 : 0;
    let quality: ConnectionQuality | undefined;
    if (loss !== undefined) {
      quality = loss > 0.01 ? "tolerable" : "healthy";
      if (this.poorIntervals >= 3) quality = loss > 0.05 ? "bad" : "unhealthy";
    }
    const metrics: MeetingMediaMetrics = {
      tracks,
      inboundBitrate: total(tracks, "receive"),
      outboundBitrate: total(tracks, "send"),
      roundTripTimeMs:
        finite(pair?.currentRoundTripTime) === undefined
          ? undefined
          : pair!.currentRoundTripTime! * 1_000,
      availableOutgoingBitrate: finite(pair?.availableOutgoingBitrate),
      relayed: candidate?.candidateType ? candidate.candidateType === "relay" : undefined,
      // Meet's loss thresholds.
      quality,
    };
    return { metrics, stalled };
  }
}
