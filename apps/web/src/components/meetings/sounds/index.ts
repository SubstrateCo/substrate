import { useEffect, useState } from "react";

import {
  createSoundLifecycle,
  type MeetingAudioStatus,
  type SoundOutput,
  type SoundPattern,
} from "./lifecycle";
import { asAudioSink, createOutputRouting } from "./output-routing";
import { useDisposeOnUnmount } from "@/hooks/lifecycle/use-dispose-on-unmount";
import { useMeetingRingPreferences } from "@/lib/device-preferences/meeting-ring";

// [frequency, offset, duration]
const patterns: Record<SoundPattern, readonly (readonly [number, number, number])[]> = {
  incoming: [
    [523.25, 0, 0.16],
    [659.25, 0.2, 0.22],
    [523.25, 0.65, 0.16],
    [659.25, 0.85, 0.22],
  ],
  outgoing: [
    [440, 0, 1.2],
    [480, 0, 1.2],
  ],
  "participant-joined": [
    [523.25, 0, 0.1],
    [659.25, 0.12, 0.15],
  ],
  "participant-left": [
    [659.25, 0, 0.1],
    [523.25, 0.12, 0.15],
  ],
  "call-ended": [
    [440, 0, 0.12],
    [349.23, 0.15, 0.22],
  ],
};

function createWebAudioOutput(): SoundOutput {
  let context: AudioContext | undefined;
  let status: MeetingAudioStatus = "inactive";
  let ringVolume = 80;
  let idle = false;
  let revision = 0;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  const voices = new Map<OscillatorNode, GainNode>();
  const emit = () => listeners.forEach((fn) => fn());
  const routing = createOutputRouting(emit);
  const isDisposed = () => status === "disposed";
  const setStatus = (next: MeetingAudioStatus) => {
    if (next !== status) {
      status = next;
      emit();
    }
  };
  const suspend = () => {
    if (!context || isDisposed()) return;
    idle = true;
    setStatus("inactive");
    void context.suspend().catch(() => {});
  };
  const scheduleIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => !voices.size && suspend(), 0);
  };
  const stop = () => {
    ++revision;
    clearTimeout(idleTimer);
    for (const [osc, gain] of voices) {
      osc.onended = null;
      osc.stop();
      osc.disconnect();
      gain.disconnect();
    }
    voices.clear();
    scheduleIdle();
  };

  return {
    setRingVolume: (v) => void (ringVolume = Math.max(0, Math.min(100, v))),
    setOutputDevice: routing.setOutputDevice,
    getOutputStatus: routing.getOutputStatus,
    getStatus: () => status,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    async activate() {
      if (isDisposed()) return status;
      if (typeof AudioContext === "undefined") {
        setStatus("unavailable");
        return status;
      }
      try {
        const creating = !context;
        const ctx = (context ??= new AudioContext());
        const resumingIdle = idle;
        idle = false;
        ctx.onstatechange = () => {
          if (isDisposed()) return;
          const active = ctx.state === "running" ? "ready" : "blocked";
          setStatus(idle ? "inactive" : active);
        };
        if (ctx.state !== "running" && !resumingIdle) setStatus("blocked");
        await Promise.all([
          ctx.resume(),
          creating ? routing.attach(asAudioSink(ctx)) : Promise.resolve(),
        ]);
        if (!isDisposed()) {
          setStatus(ctx.state === "running" ? "ready" : "blocked");
          scheduleIdle();
        }
      } catch {
        if (!isDisposed()) setStatus("blocked");
      }
      return status;
    },
    play(pattern) {
      if (isDisposed() || status === "unavailable") return;
      clearTimeout(idleTimer);
      if (idle) {
        const req = revision;
        void this.activate().then(
          (next) => next === "ready" && req === revision && this.play(pattern),
        );
        return;
      }
      if (!context || context.state !== "running") return setStatus("blocked");
      const out = routing.getOutputStatus();
      if (out === "pending" || out === "unavailable") return;
      const ring = pattern === "incoming" || pattern === "outgoing";
      let peak = 0.045;
      if (pattern === "incoming") peak = 0.28 * (ringVolume / 100);
      else if (pattern === "outgoing") peak = 0.12 * (ringVolume / 100);
      for (const [freq, offset, dur] of patterns[pattern]) {
        const osc = context.createOscillator();
        const gain = context.createGain();
        const start = context.currentTime + offset;
        osc.type = "sine";
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(peak, start + 0.015);
        if (ring) {
          gain.gain.setValueAtTime(peak, start + dur * 0.65);
          gain.gain.linearRampToValueAtTime(0, start + dur);
        } else gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
        osc.connect(gain);
        gain.connect(context.destination);
        voices.set(osc, gain);
        osc.onended = () => {
          voices.delete(osc);
          osc.disconnect();
          gain.disconnect();
          if (!voices.size) suspend();
        };
        osc.start(start);
        osc.stop(start + dur + 0.01);
      }
    },
    stop,
    dispose() {
      stop();
      clearTimeout(idleTimer);
      routing.dispose();
      setStatus("disposed");
      if (context) {
        context.onstatechange = null;
        void context.close().catch(() => {});
      }
      listeners.clear();
    },
  };
}

export function createMeetingSoundController() {
  const controller = createSoundLifecycle(createWebAudioOutput());
  const onPageHide = () => controller.stopAll();
  if (typeof window !== "undefined") window.addEventListener("pagehide", onPageHide);
  return {
    ...controller,
    dispose() {
      if (typeof window !== "undefined") window.removeEventListener("pagehide", onPageHide);
      controller.dispose();
    },
  };
}

export type MeetingSoundController = ReturnType<typeof createMeetingSoundController>;

/** This window's meeting sounds, on the person's chosen speaker and ring volume. */
export function useMeetingSounds(userId: string) {
  const [sounds] = useState(createMeetingSoundController);
  const { speakerId, volume } = useMeetingRingPreferences(userId);
  useEffect(() => void sounds.setOutputDevice(speakerId), [speakerId, sounds]);
  useEffect(() => sounds.setRingVolume(volume), [volume, sounds]);
  useDisposeOnUnmount(sounds, (c) => c.dispose());
  return sounds;
}
