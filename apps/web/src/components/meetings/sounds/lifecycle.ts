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

const clock: SoundClock = {
  now: Date.now,
  schedule(callback, delay) {
    const timer = setTimeout(callback, delay);
    return () => clearTimeout(timer);
  },
};

export function createSoundLifecycle(output: SoundOutput, timer: SoundClock = clock) {
  let ring: MeetingRing | null = null;
  let cancelTimer: (() => void) | undefined;
  let cancelExpiry: (() => void) | undefined;
  let disposed = false;
  const finishedRings = new Set<string>();
  const playedEvents = new Set<string>();

  function isDisposed() {
    return disposed;
  }
  function canTestRing() {
    return !disposed && !ring;
  }

  function stopAll() {
    if (ring) finishedRings.add(ring.id);
    ring = null;
    cancelTimer?.();
    cancelTimer = undefined;
    cancelExpiry?.();
    cancelExpiry = undefined;
    output.stop();
  }

  function pulse() {
    cancelTimer?.();
    if (!ring || disposed) return;
    const remaining = ring.expiresAt - timer.now();
    if (remaining <= 0) {
      stopAll();
      return;
    }
    output.play(ring.direction);
    cancelTimer = timer.schedule(pulse, Math.min(remaining, 3_200));
  }

  return {
    setOutputDevice: output.setOutputDevice,
    setRingVolume: output.setRingVolume,
    async testRing() {
      if (!canTestRing()) return;
      const status = await output.activate();
      if (canTestRing() && status === "ready") output.play("incoming");
      return status;
    },
    getOutputStatus: output.getOutputStatus,
    getStatus: output.getStatus,
    subscribe: output.subscribe,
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
        // A repeated server snapshot must not restart the audible pattern.
        ring = next;
        cancelExpiry?.();
        if (!Number.isFinite(next.expiresAt) || next.expiresAt <= timer.now()) stopAll();
        else cancelExpiry = timer.schedule(stopAll, next.expiresAt - timer.now());
        return;
      }
      stopAll();
      if (!next || finishedRings.has(next.id)) return;
      if (!Number.isFinite(next.expiresAt) || next.expiresAt <= timer.now()) {
        finishedRings.add(next.id);
        return;
      }
      ring = next;
      cancelExpiry = timer.schedule(stopAll, next.expiresAt - timer.now());
      pulse();
    },
    playEvent(eventId: string, cue: MeetingSoundCue) {
      if (disposed || playedEvents.has(eventId)) return;
      playedEvents.add(eventId);
      if (cue === "call-ended") stopAll();
      // Never queue a one-shot cue for a later user gesture.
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
import type { MeetingOutputStatus } from "./output-routing";
