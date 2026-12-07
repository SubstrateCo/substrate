import { useSyncExternalStore } from "react";

import AsyncStorage from "@react-native-async-storage/async-storage";
import type { z } from "zod";

export type DevicePreference<T> = {
  key: string;
  read: () => T;
  /** Writing the fallback removes the key, so a later change to the default reaches everyone. */
  write: (value: T) => void;
  subscribe: (listener: () => void) => () => void;
};

/**
 * A value kept on this device, as the web keeps it in local storage. It reads the fallback until
 * storage has loaded, then the stored value; a stored value that no longer parses is ignored.
 * Writes apply at once and save in the background.
 */
export function defineDevicePreference<T>(
  key: string,
  { schema, fallback }: { schema: z.ZodType<T>; fallback: T },
): DevicePreference<T> {
  let value = fallback;
  let loaded = false;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const load = () => {
    if (loaded) return;
    loaded = true;
    void AsyncStorage.getItem(key)
      .then((raw) => {
        if (raw === null) return;
        const parsed = schema.safeParse(JSON.parse(raw));
        if (!parsed.success) return;
        value = parsed.data;
        notify();
      })
      .catch(() => {});
  };
  return {
    key,
    read: () => {
      load();
      return value;
    },
    write: (next) => {
      loaded = true;
      value = next;
      notify();
      const raw = JSON.stringify(next);
      void (
        raw === JSON.stringify(fallback)
          ? AsyncStorage.removeItem(key)
          : AsyncStorage.setItem(key, raw)
      ).catch(() => {});
    },
    subscribe: (listener) => {
      listeners.add(listener);
      load();
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Reads a device preference and re-renders when it changes. */
export function useDevicePreference<T>(preference: DevicePreference<T>) {
  return useSyncExternalStore(preference.subscribe, preference.read, preference.read);
}
