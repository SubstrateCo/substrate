import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";

import type { MeetingMediaController } from "./controller";
import type { SpeakingAudioReading } from "./types";
import { useDisposeOnUnmount } from "@/hooks/lifecycle/use-dispose-on-unmount";

/** 150 ms audio-only WebRTC stats sampling integrates 100% of samples with zero AudioContext overhead. */
export const SPEAKING_SAMPLE_INTERVAL_MS = 150;
/** Enter speaking above ~-28 dBFS; stay speaking above ~-36 dBFS to avoid mid-word flicker. */
export const SPEAKING_ENTER_THRESHOLD = 0.04;
export const SPEAKING_EXIT_THRESHOLD = 0.015;
/** Each 150 ms energy window already filters brief clicks; onsetMs allows stricter gating when needed. */
export const SPEAKING_ONSET_MS = 0;
/** Short hold bridges pauses between syllables/words and clears promptly once speech stops. */
export const SPEAKING_HANGOVER_MS = 450;

export interface SpeakingTrackerOptions {
  enterThreshold?: number;
  exitThreshold?: number;
  onsetMs?: number;
  hangoverMs?: number;
}

export interface SpeakingStoreOptions extends SpeakingTrackerOptions {
  intervalMs?: number;
  now?: () => number;
}

export interface SpeakingSyncConfig {
  active: boolean;
  localParticipantId?: string;
  unmutedParticipantIds: readonly string[];
}

export interface MeetingSpeakingStore {
  sync(config: SpeakingSyncConfig): void;
  get(participantId: string): boolean | undefined;
  subscribeParticipant(participantId: string, listener: () => void): () => void;
  subscribeAny(listener: () => void): () => void;
  getVersion(): number;
  dispose(): void;
}

interface TrackActivityState {
  speaking: boolean;
  onsetSince: number | null;
  silentSince: number | null;
}

/**
 * Hysteresis + onset + hangover state machine for a single audio source.
 * Keeps speaking rings responsive when speech begins, steady across brief pauses,
 * and quick to clear once someone stops talking.
 */
export class SpeakingActivityTracker {
  private readonly enterThreshold: number;
  private readonly exitThreshold: number;
  private readonly onsetMs: number;
  private readonly hangoverMs: number;
  private state: TrackActivityState = { speaking: false, onsetSince: null, silentSince: null };

  constructor(options: SpeakingTrackerOptions = {}) {
    this.enterThreshold = options.enterThreshold ?? SPEAKING_ENTER_THRESHOLD;
    this.exitThreshold = options.exitThreshold ?? SPEAKING_EXIT_THRESHOLD;
    this.onsetMs = options.onsetMs ?? SPEAKING_ONSET_MS;
    this.hangoverMs = options.hangoverMs ?? SPEAKING_HANGOVER_MS;
  }

  get speaking() {
    return this.state.speaking;
  }

  sample(level: number, now: number): boolean {
    const amplitude = Number.isFinite(level) && level > 0 ? level : 0;
    if (!this.state.speaking) {
      if (amplitude >= this.enterThreshold) {
        if (this.state.onsetSince === null) this.state.onsetSince = now;
        if (now - this.state.onsetSince >= this.onsetMs) {
          this.state = { speaking: true, onsetSince: null, silentSince: null };
        }
      } else {
        this.state.onsetSince = null;
      }
      return this.state.speaking;
    }

    if (amplitude >= this.exitThreshold) {
      this.state.silentSince = null;
    } else {
      if (this.state.silentSince === null) this.state.silentSince = now;
      if (now - this.state.silentSince >= this.hangoverMs) {
        this.state = { speaking: false, onsetSince: null, silentSince: null };
      }
    }
    return this.state.speaking;
  }

  reset() {
    this.state = { speaking: false, onsetSince: null, silentSince: null };
  }
}

interface ParticipantEntry {
  trackId: string;
  energy?: number;
  duration?: number;
  tracker: SpeakingActivityTracker;
  value: boolean | undefined;
}

function intervalRms(energyDelta: number, durationDelta: number): number {
  if (durationDelta <= 0 || energyDelta <= 0) return 0;
  const rms = Math.sqrt(energyDelta / durationDelta);
  return Number.isFinite(rms) ? rms : 0;
}

/**
 * Polls only active, unmuted audio transceivers via WebRTC stats (zero AudioContext / audio thread),
 * pauses completely when hidden, and notifies only the specific participant whose state changed.
 */
export function createSpeakingStore(
  source: Pick<MeetingMediaController, "sampleSpeakingSources">,
  options: SpeakingStoreOptions = {},
): MeetingSpeakingStore {
  const intervalMs = options.intervalMs ?? SPEAKING_SAMPLE_INTERVAL_MS;
  const now = options.now ?? Date.now;

  const entries = new Map<string, ParticipantEntry>();
  const enabledIds = new Set<string>();
  const seen = new Set<string>();
  const participantListeners = new Map<string, Set<() => void>>();
  const anyListeners = new Set<() => void>();

  let localParticipantId: string | undefined;
  let active = false;
  let disposed = false;
  let busy = false;
  let epoch = 0;
  let version = 0;
  let timer: ReturnType<typeof setInterval> | undefined;

  function notifyParticipant(participantId: string) {
    const set = participantListeners.get(participantId);
    if (!set) return;
    for (const listener of set) listener();
  }

  function notifyAny() {
    ++version;
    for (const listener of anyListeners) listener();
  }

  function clearEntries() {
    if (!entries.size) return;
    let anyChanged = false;
    for (const [participantId, entry] of entries) {
      entries.delete(participantId);
      if (entry.value !== undefined) {
        notifyParticipant(participantId);
        anyChanged = true;
      }
    }
    if (anyChanged) notifyAny();
  }

  function stopPolling() {
    if (timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  }

  async function tick() {
    const canSample = !disposed && active && enabledIds.size > 0;
    if (!canSample || busy) return;
    busy = true;
    const runEpoch = epoch;
    try {
      const readings: SpeakingAudioReading[] = await source.sampleSpeakingSources();
      if (runEpoch !== epoch) return;
      applyReadings(readings, now());
    } finally {
      busy = false;
    }
  }

  function applyReadings(readings: readonly SpeakingAudioReading[], timestamp: number) {
    seen.clear();
    let anyChanged = false;

    for (const reading of readings) {
      const participantId =
        reading.direction === "send" ? localParticipantId : reading.participantId;
      if (!participantId || !enabledIds.has(participantId)) continue;
      seen.add(participantId);

      const hasCounters = reading.energy !== undefined && reading.duration !== undefined;
      const existing = entries.get(participantId);

      if (!existing || existing.trackId !== reading.trackId) {
        const previousValue = existing?.value;
        const nextValue = hasCounters ? false : undefined;
        entries.set(participantId, {
          trackId: reading.trackId,
          energy: reading.energy,
          duration: reading.duration,
          tracker: new SpeakingActivityTracker(options),
          value: nextValue,
        });
        if (previousValue !== nextValue) {
          notifyParticipant(participantId);
          anyChanged = true;
        }
        continue;
      }

      let nextValue: boolean | undefined;
      if (!hasCounters) {
        existing.energy = undefined;
        existing.duration = undefined;
        existing.tracker.reset();
        nextValue = undefined;
      } else {
        const hasBaseline = existing.energy !== undefined && existing.duration !== undefined;
        const rolledBack =
          hasBaseline &&
          (reading.energy! < existing.energy! || reading.duration! < existing.duration!);
        if (!hasBaseline || rolledBack) {
          existing.energy = reading.energy;
          existing.duration = reading.duration;
          existing.tracker.reset();
          nextValue = false;
        } else {
          const energyDelta = reading.energy! - existing.energy!;
          const durationDelta = reading.duration! - existing.duration!;
          existing.energy = reading.energy;
          existing.duration = reading.duration;
          nextValue = existing.tracker.sample(intervalRms(energyDelta, durationDelta), timestamp);
        }
      }

      if (existing.value !== nextValue) {
        existing.value = nextValue;
        notifyParticipant(participantId);
        anyChanged = true;
      }
    }

    for (const [participantId, entry] of entries) {
      if (seen.has(participantId)) continue;
      entries.delete(participantId);
      if (entry.value !== undefined) {
        notifyParticipant(participantId);
        anyChanged = true;
      }
    }

    if (anyChanged) notifyAny();
  }

  function sync(config: SpeakingSyncConfig) {
    if (disposed) return;
    localParticipantId = config.localParticipantId;
    enabledIds.clear();
    for (const id of config.unmutedParticipantIds) enabledIds.add(id);

    let anyChanged = false;
    for (const [participantId, entry] of entries) {
      if (enabledIds.has(participantId)) continue;
      entries.delete(participantId);
      if (entry.value !== undefined) {
        notifyParticipant(participantId);
        anyChanged = true;
      }
    }
    if (anyChanged) notifyAny();

    const shouldRun = config.active && enabledIds.size > 0;
    if (!shouldRun) {
      if (active) ++epoch;
      active = false;
      stopPolling();
      clearEntries();
      return;
    }

    const starting = !active;
    active = true;
    if (timer === undefined) {
      timer = setInterval(() => void tick(), intervalMs);
    }
    if (starting) void tick();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    active = false;
    ++epoch;
    stopPolling();
    entries.clear();
    enabledIds.clear();
    participantListeners.clear();
    anyListeners.clear();
  }

  return {
    sync,
    get: (participantId) => entries.get(participantId)?.value,
    subscribeParticipant(participantId, listener) {
      let set = participantListeners.get(participantId);
      if (!set) {
        set = new Set();
        participantListeners.set(participantId, set);
      }
      set.add(listener);
      return () => {
        set.delete(listener);
        if (!set.size) participantListeners.delete(participantId);
      };
    },
    subscribeAny(listener) {
      anyListeners.add(listener);
      return () => {
        anyListeners.delete(listener);
      };
    },
    getVersion: () => version,
    dispose,
  };
}

const MeetingSpeakingContext = createContext<MeetingSpeakingStore | null>(null);
export const MeetingSpeakingProvider = MeetingSpeakingContext.Provider;

function noopSubscribe() {
  return () => {};
}

/** Creates a referentially stable speaking store so speech toggles never re-render the session root. */
export function useMeetingSpeakingStore(
  controller: Pick<MeetingMediaController, "sampleSpeakingSources">,
  config: SpeakingSyncConfig,
  options?: SpeakingStoreOptions,
): MeetingSpeakingStore {
  const [store] = useState(() => createSpeakingStore(controller, options));
  useDisposeOnUnmount(store, (value) => value.dispose());
  const unmutedKey = config.unmutedParticipantIds.join(",");
  useEffect(() => {
    store.sync({
      active: config.active,
      localParticipantId: config.localParticipantId,
      unmutedParticipantIds: unmutedKey ? unmutedKey.split(",") : [],
    });
  }, [config.active, config.localParticipantId, store, unmutedKey]);
  return store;
}

/** Subscribes a single tile or list row to only its own participant's speaking state. */
export function useParticipantSpeaking(
  participantId: string,
  microphoneEnabled: boolean | undefined,
  fallback?: boolean,
): boolean | undefined {
  const store = useContext(MeetingSpeakingContext);
  const unmuted = microphoneEnabled !== false;
  const subscribe = useCallback(
    (listener: () => void) =>
      store && unmuted ? store.subscribeParticipant(participantId, listener) : noopSubscribe(),
    [participantId, store, unmuted],
  );
  const observed = useSyncExternalStore(
    subscribe,
    () => (store && unmuted ? store.get(participantId) : undefined),
    () => undefined,
  );
  if (!unmuted) return false;
  return store ? observed : fallback;
}

/** Subscribes the stage roster to speaking changes only when participants exceed the stage limit. */
export function useSpeakingRosterVersion(overflowing: boolean) {
  const store = useContext(MeetingSpeakingContext);
  const subscribe = useCallback(
    (listener: () => void) =>
      store && overflowing ? store.subscribeAny(listener) : noopSubscribe(),
    [overflowing, store],
  );
  const version = useSyncExternalStore(
    subscribe,
    () => (store && overflowing ? store.getVersion() : 0),
    () => 0,
  );
  return { store, version };
}
