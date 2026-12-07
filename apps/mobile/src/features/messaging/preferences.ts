import { useSyncExternalStore } from "react";

import type { QueryScope } from "@/queries/keys";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { z } from "zod";

/**
 * A value this device remembers, with the same storage key and format as the web app's device
 * preference. It reads from storage once, keeps the value in memory, and writes changes back.
 */
function devicePreference<T>(key: string, schema: z.ZodType<T>, fallback: T) {
  let value = fallback;
  let loaded = false;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  const load = () => {
    if (loaded) return;
    loaded = true;
    void AsyncStorage.getItem(key)
      .then((stored) => {
        if (stored === null) return;
        const parsed = schema.safeParse(JSON.parse(stored));
        if (parsed.success) {
          value = parsed.data;
          notify();
        }
      })
      .catch(() => undefined);
  };
  return {
    key,
    read: () => value,
    write(next: T) {
      value = next;
      notify();
      void AsyncStorage.setItem(key, JSON.stringify(next)).catch(() => undefined);
    },
    subscribe(listener: () => void) {
      load();
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

type DevicePreference<T> = ReturnType<typeof devicePreference<T>>;

export function usePreference<T>(preference: DevicePreference<T>) {
  return useSyncExternalStore(
    (listener) => preference.subscribe(listener),
    () => preference.read(),
  );
}

const scoped = new Map<string, DevicePreference<unknown>>();

function scopedPreference<T>(key: string, schema: z.ZodType<T>, fallback: T) {
  const existing = scoped.get(key);
  if (existing) {
    // SAFETY: each key is created by one definition below, with one schema.
    return existing as DevicePreference<T>;
  }
  const created = devicePreference(key, schema, fallback);
  // SAFETY: the map hands this value back only for this key, as the type it was created with.
  scoped.set(key, created as DevicePreference<unknown>);
  return created;
}

const workspaceKey = (name: string, { userId, organizationId }: QueryScope) =>
  `substrate:${userId}:${organizationId}:${name}`;

export const messagingPreferences = {
  conversationOpening: devicePreference<"unread" | "latest">(
    "substrate:messaging:conversation-opening",
    z.enum(["unread", "latest"]),
    "unread",
  ),
  /** Built-in sections by kind, and the person's own sections by ID. */
  collapsedSections: devicePreference<Record<string, boolean>>(
    "substrate:messaging:collapsed-sections",
    z.record(z.string().max(64), z.boolean()),
    {},
  ),
  recentConversations: (scope: QueryScope) =>
    scopedPreference<string[]>(
      workspaceKey("messaging:recent-conversations", scope),
      z.array(z.uuid()).max(50),
      [],
    ),
};
