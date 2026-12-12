/**
 * The workspace's composer drafts, keyed by conversation and thread. A change notifies only the
 * composer of that draft, so typing in one composer does not render the others.
 */
export type DraftRevision = { text: string | undefined; revision: number };

export function createDraftStore(onChange?: (key: string) => void) {
  const drafts = new Map<string, string>();
  const revisions = new Map<string, number>();
  let revision = 0;
  const listeners = new Map<string, Set<() => void>>();
  const notify = (key: string) => listeners.get(key)?.forEach((listener) => listener());
  const write = (key: string, value: string) => {
    if (drafts.get(key) === value) return;
    revisions.set(key, ++revision);
    drafts.set(key, value);
    notify(key);
    onChange?.(key);
  };
  return {
    entries: () => [...drafts.entries()].filter(([, text]) => text.trim().length > 0),
    get: (key: string) => drafts.get(key),
    capture: (key: string): DraftRevision => ({
      text: drafts.get(key),
      revision: revisions.get(key) ?? 0,
    }),
    set: write,
    restore: (key: string, value: string) => {
      if (!revisions.has(key)) write(key, value);
    },
    clear: (key: string, expected: DraftRevision) => {
      if (drafts.get(key) === expected.text && (revisions.get(key) ?? 0) === expected.revision) {
        write(key, "");
        return true;
      }
      return false;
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
          revisions.set(key, ++revision);
          drafts.delete(key);
          notify(key);
          onChange?.(key);
        }
    },
  };
}
