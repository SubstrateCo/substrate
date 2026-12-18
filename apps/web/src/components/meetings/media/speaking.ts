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

export const SPEAKING_SAMPLE_INTERVAL_MS = 150;
export const SPEAKING_ENTER_THRESHOLD = 0.04;
export const SPEAKING_EXIT_THRESHOLD = 0.015;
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

/** Hysteresis + hangover state machine for a single audio source. */
export class SpeakingActivityTracker {
  private readonly enter: number;
  private readonly exit: number;
  private readonly hangover: number;
  private isSpeaking = false;
  private silentSince: number | null = null;
  constructor(opts: SpeakingTrackerOptions = {}) {
    this.enter = opts.enterThreshold ?? SPEAKING_ENTER_THRESHOLD;
    this.exit = opts.exitThreshold ?? SPEAKING_EXIT_THRESHOLD;
    this.hangover = opts.hangoverMs ?? SPEAKING_HANGOVER_MS;
  }
  get speaking() {
    return this.isSpeaking;
  }
  sample(level: number, now: number): boolean {
    const amp = Number.isFinite(level) && level > 0 ? level : 0;
    if (!this.isSpeaking) {
      if (amp >= this.enter) {
        this.isSpeaking = true;
        this.silentSince = null;
      }
      return this.isSpeaking;
    }
    if (amp >= this.exit) this.silentSince = null;
    else if (now - (this.silentSince ??= now) >= this.hangover) this.reset();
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

/** Polls active, unmuted audio transceivers via WebRTC stats and notifies only changed participants. */
export function createSpeakingStore(
  source: Pick<MeetingMediaController, "sampleSpeakingSources">,
  options: SpeakingStoreOptions = {},
): MeetingSpeakingStore {
  const intervalMs = options.intervalMs ?? SPEAKING_SAMPLE_INTERVAL_MS;
  const now = options.now ?? Date.now;
  const entries = new Map<string, ParticipantEntry>();
  const participantListeners = new Map<string, Set<() => void>>();
  const anyListeners = new Set<() => void>();
  let enabledIds = new Set<string>();
  let localParticipantId: string | undefined;
  let disposed = false;
  let busy = false;
  let epoch = 0;
  let version = 0;
  let timer: ReturnType<typeof setInterval> | undefined;

  const notify = (id: string) => participantListeners.get(id)?.forEach((fn) => fn());
  const notifyAny = () => {
    ++version;
    anyListeners.forEach((fn) => fn());
  };
  const subscribe = (set: Set<() => void>, fn: () => void, onEmpty?: () => void) => {
    set.add(fn);
    return () => {
      set.delete(fn);
      if (!set.size) onEmpty?.();
    };
  };
  const prune = (keep?: ReadonlySet<string>) => {
    let changed = false;
    for (const [id, entry] of entries) {
      if (keep?.has(id)) continue;
      entries.delete(id);
      if (entry.value !== undefined) {
        notify(id);
        changed = true;
      }
    }
    return changed;
  };
  function applyReadings(readings: readonly SpeakingAudioReading[], timestamp: number) {
    const seen = new Set<string>();
    let anyChanged = false;
    for (const r of readings) {
      const id = r.direction === "send" ? localParticipantId : r.participantId;
      if (!id || !enabledIds.has(id)) continue;
      seen.add(id);
      const hasCounters = r.energy !== undefined && r.duration !== undefined;
      const prev = entries.get(id);
      const prevValue = prev?.value;
      let entry = prev;
      let next: boolean | undefined;
      if (!entry || entry.trackId !== r.trackId) {
        next = hasCounters ? false : undefined;
        entry = {
          trackId: r.trackId,
          energy: r.energy,
          duration: r.duration,
          tracker: new SpeakingActivityTracker(options),
          value: next,
        };
        entries.set(id, entry);
      } else if (!hasCounters) {
        entry.energy = entry.duration = undefined;
        entry.tracker.reset();
      } else {
        const rms =
          entry.energy !== undefined && entry.duration !== undefined
            ? intervalAudioRms(entry.energy, entry.duration, r.energy!, r.duration!)
            : null;
        entry.energy = r.energy;
        entry.duration = r.duration;
        if (rms === null) {
          entry.tracker.reset();
          next = false;
        } else next = entry.tracker.sample(rms, timestamp);
      }
      entry.value = next;
      if (prevValue !== next) {
        notify(id);
        anyChanged = true;
      }
    }
    if (prune(seen) || anyChanged) notifyAny();
  }
  async function tick() {
    if (disposed || !timer || busy) return;
    busy = true;
    const runEpoch = epoch;
    try {
      const readings = await source.sampleSpeakingSources();
      if (runEpoch === epoch) applyReadings(readings, now());
    } finally {
      busy = false;
    }
  }
  return {
    sync(config) {
      if (disposed) return;
      localParticipantId = config.localParticipantId;
      enabledIds = new Set(config.unmutedParticipantIds);
      if (prune(enabledIds)) notifyAny();
      if (!config.active || !enabledIds.size) {
        if (timer) {
          ++epoch;
          clearInterval(timer);
          timer = undefined;
        }
        if (prune()) notifyAny();
        return;
      }
      if (!timer) {
        timer = setInterval(() => void tick(), intervalMs);
        void tick();
      }
    },
    get: (id) => entries.get(id)?.value,
    subscribeParticipant(id, fn) {
      let set = participantListeners.get(id);
      if (!set) participantListeners.set(id, (set = new Set()));
      return subscribe(set, fn, () => participantListeners.delete(id));
    },
    subscribeAny: (fn) => subscribe(anyListeners, fn),
    getVersion: () => version,
    dispose() {
      if (disposed) return;
      disposed = true;
      ++epoch;
      clearInterval(timer);
      timer = undefined;
      entries.clear();
      enabledIds.clear();
      participantListeners.clear();
      anyListeners.clear();
    },
  };
}

const MeetingSpeakingContext = createContext<MeetingSpeakingStore | null>(null);
export const MeetingSpeakingProvider = MeetingSpeakingContext.Provider;
const noop = () => () => {};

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
    (fn: () => void) => (store && unmuted ? store.subscribeParticipant(participantId, fn) : noop()),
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
    (fn: () => void) => (store && overflowing ? store.subscribeAny(fn) : noop()),
    [overflowing, store],
  );
  const version = useSyncExternalStore(
    subscribe,
    () => (store && overflowing ? store.getVersion() : 0),
    () => 0,
  );
  return { store, version };
}
