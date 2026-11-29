import { useCallback, useSyncExternalStore } from "react";

import type { z } from "zod";

type Options<T> = {
  schema: z.ZodType<T>;
  fallback: T;
  /** `text` stores the value as a plain string, for values saved before this store existed. */
  format?: "json" | "text";
};

export type Preference<T> = {
  key: string;
  fallback: T;
  read: () => T;
  /** Writing the fallback removes the key. */
  write: (value: T) => void;
  subscribe: (listener: () => void) => () => void;
};

const listeners = new Map<string, Set<() => void>>();
const decoded = new Map<string, { raw: string | null; value: unknown }>();
/** Values that storage refused, so the change still holds until the app reloads. */
const unsaved = new Map<string, string | null>();
let watchingOtherWindows = false;

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

function getRaw(key: string) {
  if (unsaved.has(key)) return unsaved.get(key)!;
  try {
    return storage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function setRaw(key: string, raw: string | null) {
  try {
    const target = storage();
    if (!target) throw new Error("Storage is unavailable.");
    if (raw === null) target.removeItem(key);
    else target.setItem(key, raw);
    unsaved.delete(key);
  } catch {
    unsaved.set(key, raw);
  }
}

function notify(key: string | null) {
  for (const [watched, set] of listeners)
    if (key === null || key === watched) for (const listener of set) listener();
}

function subscribe(key: string, listener: () => void) {
  if (!watchingOtherWindows && typeof window !== "undefined") {
    watchingOtherWindows = true;
    window.addEventListener("storage", (event) => {
      if (event.key === null) unsaved.clear();
      else unsaved.delete(event.key);
      notify(event.key);
    });
  }
  const set = listeners.get(key) ?? new Set();
  set.add(listener);
  listeners.set(key, set);
  return () => {
    set.delete(listener);
    if (!set.size) listeners.delete(key);
  };
}

/**
 * A value kept in this device's storage. Reads never throw: a missing, unreadable, or invalid
 * value returns the fallback. Writes never throw: when storage is full or blocked, the value
 * holds in memory until the app reloads.
 */
export function definePreference<T>(
  key: string,
  { schema, fallback, format = "json" }: Options<T>,
): Preference<T> {
  const encode = (value: T) => (format === "text" ? String(value) : JSON.stringify(value));
  const decode = (raw: string | null): T => {
    if (raw === null) return fallback;
    try {
      const parsed = schema.safeParse(format === "text" ? raw : JSON.parse(raw));
      return parsed.success ? parsed.data : fallback;
    } catch {
      return fallback;
    }
  };
  return {
    key,
    fallback,
    read: () => {
      const raw = getRaw(key);
      const cached = decoded.get(key);
      if (cached && cached.raw === raw) {
        // SAFETY: each key belongs to one preference, so its cached value was decoded as `T`.
        return cached.value as T;
      }
      const value = decode(raw);
      decoded.set(key, { raw, value });
      return value;
    },
    write: (value) => {
      const raw = encode(value) === encode(fallback) ? null : encode(value);
      if (getRaw(key) === raw) return;
      setRaw(key, raw);
      notify(key);
    },
    subscribe: (listener) => subscribe(key, listener),
  };
}

/** A device preference with one stored value per scope, such as per project or per user. */
export function defineScopedPreference<T, Scope>(
  key: (scope: Scope) => string,
  options: Options<T>,
): (scope: Scope) => Preference<T> {
  return (scope) => definePreference(key(scope), options);
}

/** Reads a preference and re-renders when this window or another window changes it. */
export function usePreference<T>(preference: Preference<T>) {
  const { key, read, fallback } = preference;
  const subscribeToKey = useCallback((listener: () => void) => subscribe(key, listener), [key]);
  return useSyncExternalStore(subscribeToKey, read, () => fallback);
}
