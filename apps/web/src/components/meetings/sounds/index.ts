import {
  createSoundLifecycle,
  type MeetingAudioStatus,
  type SoundOutput,
  type SoundPattern,
} from "./lifecycle";
import { createOutputRouting, type AudioSink } from "./output-routing";

function supportsOutputRouting(context: AudioContext): context is AudioContext & AudioSink {
  // oxlint-disable-next-line deslop/no-runtime-typeof -- Web Audio capability differs by browser; verify the optional method before calling it.
  return "setSinkId" in context && typeof context.setSinkId === "function";
}

// Each tuple is [frequency, offset, duration]. Rings use a sustained envelope at the ring volume.
const patterns: Record<SoundPattern, readonly (readonly [number, number, number])[]> = {
  incoming: [
    [523.25, 0, 0.16],
    [659.25, 0.2, 0.22],
    [523.25, 0.65, 0.16],
    [659.25, 0.85, 0.22],
  ],
  // A ringback: a long two-tone burst each pulse, so the caller hears that the call is ringing.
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
  const listeners = new Set<() => void>();
  const voices = new Map<OscillatorNode, GainNode>();
  const routing = createOutputRouting(() => {
    for (const listener of listeners) listener();
  });

  function isDisposed() {
    return status === "disposed";
  }

  function updateStatus(next: MeetingAudioStatus) {
    if (next === status) return;
    status = next;
    for (const listener of listeners) listener();
  }

  function stop() {
    for (const [oscillator, gain] of voices) {
      oscillator.onended = null;
      oscillator.stop();
      oscillator.disconnect();
      gain.disconnect();
    }
    voices.clear();
  }

  return {
    setRingVolume(volume) {
      ringVolume = Math.max(0, Math.min(100, volume));
    },
    setOutputDevice: routing.setOutputDevice,
    getOutputStatus: routing.getOutputStatus,
    getStatus: () => status,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async activate() {
      if (status === "disposed") return status;
      if (typeof AudioContext === "undefined") {
        updateStatus("unavailable");
        return status;
      }
      try {
        const creating = !context;
        context ??= new AudioContext();
        const activeContext = context;
        context.onstatechange = () => {
          if (status !== "disposed") {
            updateStatus(context?.state === "running" ? "ready" : "blocked");
          }
        };
        if (context.state !== "running") updateStatus("blocked");
        // Call directly from a user gesture; do not await other work first.
        const resumed = context.resume();
        const routed = creating
          ? routing.attach(
              supportsOutputRouting(activeContext)
                ? { setSinkId: (deviceId) => activeContext.setSinkId(deviceId) }
                : null,
            )
          : Promise.resolve(routing.getOutputStatus());
        await Promise.all([resumed, routed]);
        if (!isDisposed()) {
          updateStatus(context.state === "running" ? "ready" : "blocked");
        }
      } catch {
        if (!isDisposed()) updateStatus("blocked");
      }
      return status;
    },
    play(pattern) {
      if (status === "disposed" || status === "unavailable") return;
      if (!context || context.state !== "running") {
        updateStatus("blocked");
        return;
      }
      const outputStatus = routing.getOutputStatus();
      if (outputStatus === "pending" || outputStatus === "unavailable") return;
      for (const [frequency, offset, duration] of patterns[pattern]) {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        const start = context.currentTime + offset;
        oscillator.type = "sine";
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0, start);
        const ring = pattern === "incoming" || pattern === "outgoing";
        let peak = 0.045;
        if (pattern === "incoming") peak = 0.28 * (ringVolume / 100);
        else if (pattern === "outgoing") peak = 0.12 * (ringVolume / 100);
        gain.gain.linearRampToValueAtTime(peak, start + 0.015);
        if (ring) {
          gain.gain.setValueAtTime(peak, start + duration * 0.65);
          gain.gain.linearRampToValueAtTime(0, start + duration);
        } else {
          gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
        }
        oscillator.connect(gain);
        gain.connect(context.destination);
        voices.set(oscillator, gain);
        oscillator.onended = () => {
          voices.delete(oscillator);
          oscillator.disconnect();
          gain.disconnect();
        };
        oscillator.start(start);
        oscillator.stop(start + duration + 0.01);
      }
    },
    stop,
    dispose() {
      stop();
      routing.dispose();
      updateStatus("disposed");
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
