import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";

import type { MeetingMediaController } from "./controller";
import { intervalAudioRms } from "./stats";
import type { SpeakingAudioReading } from "./types";
import { useDisposeOnUnmount } from "@/hooks/lifecycle/use-dispose-on-unmount";

/** 150 ms audio-only WebRTC stats sampling integrates 100% of samples with zero AudioContext overhead. */
export const SPEAKING_SAMPLE_INTERVAL_MS = 150;
/** Enter speaking above ~-28 dBFS; stay speaking above ~-36 dBFS to avoid mid-word flicker. */
export const SPEAKING_ENTER_THRESHOLD = 0.04;
export const SPEAKING_EXIT_THRESHOLD = 0.015;
/** Short hold bridges pauses between syllables/words and clears promptly once speech stops. */
export const SPEAKING_HANGOVER_MS = 450;

export interface SpeakingTrackerOptions {
  enterThreshold?: number;
  exitThreshold?: number;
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

/**
 * Hysteresis + hangover state machine for a single audio source.
 * Keeps speaking rings responsive when speech begins, steady across brief pauses,
 * and quick to clear once someone stops talking.
 */
export class SpeakingActivityTracker {
  private readonly enterThreshold: number;
  private readonly exitThreshold: number;
  private readonly hangoverMs: number;
  private isSpeaking = false;
  private silentSince: number | null = null;

  constructor(options: SpeakingTrackerOptions = {}) {
    this.enterThreshold = options.enterThreshold ?? SPEAKING_ENTER_THRESHOLD;
    this.exitThreshold = options.exitThreshold ?? SPEAKING_EXIT_THRESHOLD;
    this.hangoverMs = options.hangoverMs ?? SPEAKING_HANGOVER_MS;
  }

  get speaking() {
    return this.isSpeaking;
  }

  sample(level: number, now: number): boolean {
    const amplitude = Number.isFinite(level) && level > 0 ? level : 0;
    if (!this.isSpeaking) {
      if (amplitude >= this.enterThreshold) {
        this.isSpeaking = true;
        this.silentSince = null;
      }
      return this.isSpeaking;
    }
    if (amplitude >= this.exitThreshold) {
      this.silentSince = null;
    } else {
      this.silentSince ??= now;
      if (now - this.silentSince >= this.hangoverMs) this.reset();
    }
    return this.isSpeaking;
  }

  reset() {
    this.isSpeaking = false;
    this.silentSince = null;
  }
}

interface ParticipantEntry {
  trackId: string;
  energy?: number;
  duration?: number;
  tracker: SpeakingActivityTracker;
  value: boolean | undefined;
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
    for (const listener of participantListeners.get(participantId) ?? []) listener();
  }

  function notifyAny() {
    ++version;
    for (const listener of anyListeners) listener();
  }

  function pruneEntries(keep?: ReadonlySet<string>) {
    let changed = false;
    for (const [id, entry] of entries) {
      if (keep?.has(id)) continue;
      entries.delete(id);
      if (entry.value !== undefined) {
        notifyParticipant(id);
        changed = true;
      }
    }
    return changed;
  }

  function stopPolling() {
    if (timer === undefined) return;
    clearInterval(timer);
    timer = undefined;
  }

  function nextEntryValue(
    entry: ParticipantEntry,
    reading: SpeakingAudioReading,
    timestamp: number,
  ): boolean | undefined {
    const hasCounters = reading.energy !== undefined && reading.duration !== undefined;
    if (!hasCounters) {
      entry.energy = undefined;
      entry.duration = undefined;
      entry.tracker.reset();
      return undefined;
    }
    const rms =
      entry.energy !== undefined && entry.duration !== undefined
        ? intervalAudioRms(entry.energy, entry.duration, reading.energy!, reading.duration!)
        : null;
    entry.energy = reading.energy;
    entry.duration = reading.duration;
    if (rms === null) {
      entry.tracker.reset();
      return false;
    }
    return entry.tracker.sample(rms, timestamp);
  }

  function applyReadings(readings: readonly SpeakingAudioReading[], timestamp: number) {
    seen.clear();
    let anyChanged = false;

    for (const reading of readings) {
      const participantId =
        reading.direction === "send" ? localParticipantId : reading.participantId;
      if (!participantId || !enabledIds.has(participantId)) continue;
      seen.add(participantId);

      const existing = entries.get(participantId);
      if (!existing || existing.trackId !== reading.trackId) {
        const hasCounters = reading.energy !== undefined && reading.duration !== undefined;
        const nextValue = hasCounters ? false : undefined;
        entries.set(participantId, {
          trackId: reading.trackId,
          energy: reading.energy,
          duration: reading.duration,
          tracker: new SpeakingActivityTracker(options),
          value: nextValue,
        });
        if (existing?.value !== nextValue) {
          notifyParticipant(participantId);
          anyChanged = true;
        }
        continue;
      }

      const nextValue = nextEntryValue(existing, reading, timestamp);
      if (existing.value !== nextValue) {
        existing.value = nextValue;
        notifyParticipant(participantId);
        anyChanged = true;
      }
    }

    if (pruneEntries(seen) || anyChanged) notifyAny();
  }

  async function tick() {
    const canSample = !disposed && active && enabledIds.size > 0;
    if (!canSample || busy) return;
    busy = true;
    const runEpoch = epoch;
    try {
      const readings = await source.sampleSpeakingSources();
      if (runEpoch === epoch) applyReadings(readings, now());
    } finally {
      busy = false;
    }
  }

  function sync(config: SpeakingSyncConfig) {
    if (disposed) return;
    localParticipantId = config.localParticipantId;
    enabledIds.clear();
    for (const id of config.unmutedParticipantIds) enabledIds.add(id);

    if (pruneEntries(enabledIds)) notifyAny();

    if (!config.active || enabledIds.size === 0) {
      if (active) ++epoch;
      active = false;
      stopPolling();
      if (pruneEntries()) notifyAny();
      return;
    }

    const starting = !active;
    active = true;
    timer ??= setInterval(() => void tick(), intervalMs);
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

  function subscribe(set: Set<() => void>, listener: () => void, onEmpty?: () => void) {
    set.add(listener);
    return () => {
      set.delete(listener);
      if (!set.size) onEmpty?.();
    };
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
      return subscribe(set, listener, () => participantListeners.delete(participantId));
    },
    subscribeAny: (listener) => subscribe(anyListeners, listener),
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
