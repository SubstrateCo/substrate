/**
 * The workspace's composer drafts, keyed by conversation and thread. A change notifies only the
 * composer of that draft, so typing in one composer does not render the others.
 */
export function createDraftStore() {
  const drafts = new Map<string, string>();
  const listeners = new Map<string, Set<() => void>>();
  const notify = (key: string) => listeners.get(key)?.forEach((listener) => listener());
  const write = (key: string, value: string) => {
    if (drafts.get(key) === value) return;
    drafts.set(key, value);
    notify(key);
  };
  return {
    entries: () => [...drafts.entries()].filter(([, text]) => text.trim().length > 0),
    get: (key: string) => drafts.get(key),
    set: write,
    clear: (key: string, expected: string) => {
      if (drafts.get(key) === expected) write(key, "");
    },
    subscribe: (key: string, listener: () => void) => {
      let set = listeners.get(key);
      if (!set) {
        set = new Set();
        listeners.set(key, set);
      }
      set.add(listener);
      return () => {
        set.delete(listener);
        if (!set.size) listeners.delete(key);
      };
    },
    /** Drops the drafts whose conversation the person can no longer open. */
    keep: (accessible: (key: string) => boolean) => {
      for (const key of drafts.keys())
        if (!accessible(key)) {
          drafts.delete(key);
          notify(key);
        }
    },
  };
}
