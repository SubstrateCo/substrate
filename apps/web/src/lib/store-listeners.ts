export function createStoreListeners() {
  const listeners = new Set<() => void>();
  return {
    subscribe(this: void, listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    notify(this: void) {
      for (const listener of listeners) listener();
    },
  };
}
