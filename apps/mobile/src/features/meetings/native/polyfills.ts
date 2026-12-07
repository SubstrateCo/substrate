/**
 * The web globals PartyTracks needs that Hermes and React Native 0.85 lack: `EventTarget` and
 * `CustomEvent` for its request log, and `crypto.randomUUID` for its track names. Each is
 * installed only when missing.
 */

type Listener = ((event: Event) => void) | { handleEvent(event: Event): void };

class MinimalEvent {
  readonly type: string;
  target: unknown = null;
  constructor(type: string) {
    this.type = type;
  }
}

class MinimalCustomEvent<T = unknown> extends MinimalEvent {
  readonly detail: T | undefined;
  constructor(type: string, init?: { detail?: T }) {
    super(type);
    this.detail = init?.detail;
  }
}

class MinimalEventTarget {
  #listeners = new Map<string, Set<Listener>>();
  addEventListener(type: string, listener: Listener | null) {
    if (!listener) return;
    const set = this.#listeners.get(type) ?? new Set<Listener>();
    set.add(listener);
    this.#listeners.set(type, set);
  }
  removeEventListener(type: string, listener: Listener | null) {
    if (listener) this.#listeners.get(type)?.delete(listener);
  }
  dispatchEvent(event: MinimalEvent) {
    event.target = this;
    for (const listener of [...(this.#listeners.get(event.type) ?? [])]) {
      // SAFETY: listeners receive the minimal event, which carries the fields PartyTracks reads.
      const dispatched = event as unknown as Event;
      if (typeof listener === "function") listener(dispatched);
      else listener.handleEvent(dispatched);
    }
    return true;
  }
}

/** A version 4 UUID. Track names need uniqueness within a session, not secrecy. */
export function randomUUID(
  random: () => number = Math.random,
): `${string}-${string}-${string}-${string}-${string}` {
  const hex = Array.from({ length: 32 }, () => Math.floor(random() * 16));
  hex[12] = 4;
  hex[16] = 8 + (hex[16]! % 4);
  const text = hex.map((digit) => digit.toString(16)).join("");
  return `${text.slice(0, 8)}-${text.slice(8, 12)}-${text.slice(12, 16)}-${text.slice(16, 20)}-${text.slice(20)}`;
}

// SAFETY: the global object is a plain property bag at runtime.
const globals = globalThis as unknown as Record<string, unknown>;

export function installMeetingPolyfills(target: Record<string, unknown> = globals) {
  target.EventTarget ??= MinimalEventTarget;
  target.Event ??= MinimalEvent;
  target.CustomEvent ??= MinimalCustomEvent;
  const crypto = (target.crypto ??= {}) as { randomUUID?: () => string };
  crypto.randomUUID ??= () => randomUUID();
}
