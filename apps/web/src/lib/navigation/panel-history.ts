import type { HistoryLocation, RouterHistory } from "@tanstack/react-router";

type ReturnDelta = (href: string, keys: readonly string[]) => number | undefined;
const returns = new WeakMap<RouterHistory, ReturnDelta>();
const backs = new WeakMap<RouterHistory, () => string | undefined>();
const listeners = new WeakMap<RouterHistory, Set<() => void>>();
const panelKeys = [
  "record",
  "recordId",
  "contactId",
  "interactionId",
  "taskId",
  "eventId",
  "rowId",
  "sheet",
  "settings",
  "messageId",
  "turnId",
  "itemId",
  "attentionId",
];

function address(href: string, omit: readonly string[] = []) {
  const url = new URL(href, "https://workspace.invalid");
  for (const key of omit) url.searchParams.delete(key);
  url.searchParams.sort();
  return `${url.pathname}${url.search}${url.hash}`;
}

const workspace = (href: string) =>
  new URL(href, "https://workspace.invalid").searchParams.get("workspaceId");

export function trackPanelHistory(history: RouterHistory) {
  const entries = new Map<number, HistoryLocation>();
  const observers = new Set<() => void>();
  listeners.set(history, observers);
  let scope = workspace(history.location.href);
  let lastKnown = -1;
  function remember(location: HistoryLocation) {
    const index = location.state.__TSR_index;
    entries.set(index, location);
    lastKnown = Math.max(lastKnown, index);
  }
  remember(history.location);
  history.subscribe(({ location, action }) => {
    const nextScope = workspace(location.href);
    const index = location.state.__TSR_index;
    if (nextScope !== scope) {
      entries.clear();
      lastKnown = -1;
    }
    scope = nextScope;
    if (action.type === "PUSH") {
      // Only a push after going back can supersede known forward entries.
      if (index <= lastKnown) {
        for (const position of entries.keys()) if (position >= index) entries.delete(position);
        lastKnown = index - 1;
      }
    } else if (
      action.type !== "REPLACE" &&
      entries.has(index) &&
      entries.get(index)?.state.__TSR_key !== location.state.__TSR_key
    ) {
      entries.clear();
      lastKnown = -1;
    }
    // Browser history flushes in a microtask. A second navigation in the same event can replace
    // the queued destination; do not treat its superseded intermediate entry as an opener.
    queueMicrotask(() => {
      const current = history.location;
      if (current.state.__TSR_key === location.state.__TSR_key && current.href === location.href)
        remember(location);
      observers.forEach((listener) => listener());
    });
  });
  returns.set(history, (href, keys) => {
    const current = history.location;
    const index = current.state.__TSR_index;
    const target = address(href);
    const background = address(href, keys);
    const sameWorkspace = scope && scope === workspace(href);
    const currentKey = current.state.__TSR_key;
    const knownEntry = !!currentKey && entries.get(index)?.state.__TSR_key === currentKey;
    if (!sameWorkspace || !knownEntry || address(current.href, keys) !== background) return;
    for (let position = index - 1; position >= 0; position--) {
      const entry = entries.get(position);
      if (!entry || address(entry.href, keys) !== background) return;
      if (address(entry.href) === target) return position - index;
    }
  });
  backs.set(history, () => {
    const current = history.location;
    const index = current.state.__TSR_index;
    const previous = entries.get(index - 1);
    if (!scope || entries.get(index)?.state.__TSR_key !== current.state.__TSR_key || !previous)
      return;
    if (address(current.href, panelKeys) !== address(previous.href, panelKeys)) return;
    const before = new URL(previous.href, "https://workspace.invalid");
    if (!panelKeys.some((key) => before.searchParams.has(key))) return;
    if (address(current.href) === address(previous.href)) return;
    return previous.href;
  });
}

export function panelReturnDelta(history: RouterHistory, href: string, keys: readonly string[]) {
  return returns.get(history)?.(href, keys);
}

export function panelBackHref(history: RouterHistory) {
  return backs.get(history)?.();
}

export function subscribePanelHistory(history: RouterHistory, listener: () => void) {
  const observers = listeners.get(history);
  observers?.add(listener);
  return () => {
    observers?.delete(listener);
  };
}
