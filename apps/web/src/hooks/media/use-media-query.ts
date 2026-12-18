import { useSyncExternalStore } from "react";

type MediaEntry = { list: MediaQueryList; listeners: Set<() => void>; notify: () => void };

const media = new Map<string, MediaEntry>();

/**
 * One `MediaQueryList` and one change listener per query, shared by every component that reads
 * it. Message rows each read a query, so a list of N rows would otherwise build a new list on
 * every snapshot read and hold N listeners.
 */
function mediaEntry(query: string) {
  let entry = media.get(query);
  if (!entry) {
    const listeners = new Set<() => void>();
    entry = {
      list: globalThis.matchMedia(query),
      listeners,
      notify: () => listeners.forEach((listener) => listener()),
    };
    media.set(query, entry);
  }
  return entry;
}

export function subscribeMediaQuery(query: string, callback: () => void) {
  const entry = mediaEntry(query);
  if (!entry.listeners.size) entry.list.addEventListener("change", entry.notify);
  entry.listeners.add(callback);
  return () => {
    entry.listeners.delete(callback);
    if (!entry.listeners.size) entry.list.removeEventListener("change", entry.notify);
  };
}

export function mediaQueryMatches(query: string) {
  return mediaEntry(query).list.matches;
}

export function useMediaQuery(query: string) {
  return useSyncExternalStore(
    (callback) => subscribeMediaQuery(query, callback),
    () => mediaQueryMatches(query),
    () => true,
  );
}

const widths = {
  sm: "(width >= 40rem)",
  md: "(width >= 48rem)",
  lg: "(width >= 64rem)",
} as const;

export function useMinWidth(breakpoint: keyof typeof widths) {
  return useMediaQuery(widths[breakpoint]);
}

export function useCoarsePointer() {
  return useMediaQuery("(pointer: coarse)");
}

/** True on narrow touch screens (phone layout + coarse pointer). */
export function usePhone() {
  const desktop = useMinWidth("md");
  const coarse = useCoarsePointer();
  return !desktop && coarse;
}
