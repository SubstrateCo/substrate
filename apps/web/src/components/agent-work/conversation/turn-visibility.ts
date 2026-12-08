import { useSyncExternalStore } from "react";

export type TurnVisibilityChange = (turnId: string, element: Element, visible: boolean) => void;

/**
 * Which elements of each turn are in view. Turn statuses report into it as they scroll; only the
 * readers that subscribe re-render, not the conversation around them.
 */
export function createTurnVisibility() {
  let visible: ReadonlyMap<string, ReadonlySet<Element>> = new Map<string, ReadonlySet<Element>>();
  const listeners = new Set<() => void>();
  const change: TurnVisibilityChange = (turnId, element, inView) => {
    const elements = visible.get(turnId) ?? new Set<Element>();
    if (visible.has(turnId) && elements.has(element) === inView) return;
    const nextElements = new Set(elements);
    if (inView) nextElements.add(element);
    else nextElements.delete(element);
    visible = new Map(visible).set(turnId, nextElements);
    for (const listener of listeners) listener();
  };
  return {
    change,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    snapshot: () => visible,
  };
}

export type TurnVisibility = ReturnType<typeof createTurnVisibility>;

export function createPaneVisibility() {
  return { turns: createTurnVisibility(), attention: createTurnVisibility() };
}

export type PaneVisibility = ReturnType<typeof createPaneVisibility>;

/** A turn is visible only when at least one of its inline elements is in view. */
export function useVisibleTurns(store: TurnVisibility) {
  const visible = useSyncExternalStore(store.subscribe, store.snapshot);
  const visibleIds = new Set<string>();
  for (const [turnId, elements] of visible) if (elements.size) visibleIds.add(turnId);
  return { visibleIds };
}
