import type { MeetingOutputStatus } from "./output-routing";

export type MeetingSoundCue = "participant-joined" | "participant-left" | "call-ended";
export type MeetingRing = { id: string; direction: "incoming" | "outgoing"; expiresAt: number };
export type MeetingAudioStatus = "inactive" | "ready" | "blocked" | "unavailable" | "disposed";
export type SoundPattern = MeetingSoundCue | MeetingRing["direction"];

export interface SoundOutput {
  setOutputDevice: (deviceId: string) => Promise<MeetingOutputStatus>;
  getOutputStatus: () => MeetingOutputStatus;
  activate: () => Promise<MeetingAudioStatus>;
  getStatus: () => MeetingAudioStatus;
  subscribe: (listener: () => void) => () => void;
  play: (pattern: SoundPattern) => void;
  setRingVolume: (volume: number) => void;
  stop: () => void;
  dispose: () => void;
}
interface SoundClock {
  now: () => number;
  schedule: (callback: () => void, delay: number) => () => void;
}

const defaultClock: SoundClock = {
  now: Date.now,
  schedule(callback, delay) {
    const timer = setTimeout(callback, delay);
    return () => clearTimeout(timer);
  },
};

export function createSoundLifecycle(output: SoundOutput, timer: SoundClock = defaultClock) {
  let ring: MeetingRing | null = null;
  let cancelPulse: (() => void) | undefined;
  let cancelExpiry: (() => void) | undefined;
  let disposed = false;
  const finishedRings = new Set<string>();
  const playedEvents = new Set<string>();
  const isDisposed = () => disposed;
  const canTestRing = () => !disposed && !ring;

  function stopAll() {
    if (ring) finishedRings.add(ring.id);
    ring = null;
    cancelPulse?.();
    cancelExpiry?.();
    cancelPulse = cancelExpiry = undefined;
    output.stop();
  }
  function pulse() {
    cancelPulse?.();
    if (!ring || disposed) return;
    const remaining = ring.expiresAt - timer.now();
    if (remaining <= 0) return stopAll();
    output.play(ring.direction);
    cancelPulse = timer.schedule(pulse, Math.min(remaining, 3_200));
  }
  function scheduleExpiry(expiresAt: number) {
    cancelExpiry?.();
    const remaining = expiresAt - timer.now();
    if (!Number.isFinite(expiresAt) || remaining <= 0) return false;
    cancelExpiry = timer.schedule(stopAll, remaining);
    return true;
  }

  return {
    setOutputDevice: output.setOutputDevice,
    setRingVolume: output.setRingVolume,
    getOutputStatus: output.getOutputStatus,
    getStatus: output.getStatus,
    subscribe: output.subscribe,
    async testRing() {
      if (!canTestRing()) return;
      const status = await output.activate();
      if (canTestRing() && status === "ready") output.play("incoming");
      return status;
    },
    async activate() {
      if (disposed) return "disposed" as const;
      const wasReady = output.getStatus() === "ready";
      const status = await output.activate();
      const becameReady = !wasReady && status === "ready";
      if (!isDisposed() && ring && becameReady) pulse();
      return status;
    },
    setRing(next: MeetingRing | null) {
      if (disposed) return;
      if (next && ring?.id === next.id) {
        ring = next;
        if (!scheduleExpiry(next.expiresAt)) stopAll();
        return;
      }
      stopAll();
      if (!next || finishedRings.has(next.id)) return;
      if (!scheduleExpiry(next.expiresAt)) return void finishedRings.add(next.id);
      ring = next;
      pulse();
    },
    playEvent(eventId: string, cue: MeetingSoundCue) {
      if (disposed || playedEvents.has(eventId)) return;
      playedEvents.add(eventId);
      if (cue === "call-ended") stopAll();
      output.play(cue);
    },
    stopAll,
    dispose() {
      if (disposed) return;
      disposed = true;
      stopAll();
      output.dispose();
    },
  };
}
