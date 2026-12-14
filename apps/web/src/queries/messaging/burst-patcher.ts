type Read = { shouldApply: () => boolean; fallback: () => void };
type Pending = { next?: Read; timer?: ReturnType<typeof setTimeout> };

/** Keep one leading read and a trailing read for hints received during the read or its window. */
export function createBurstPatcher<Location>(
  delayMs: number,
  keyOf: (location: Location) => string,
  apply: (location: Location, current: () => boolean) => Promise<boolean>,
) {
  const pending = new Map<string, Pending>();

  async function run(key: string, location: Location, entry: Pending, read: Read) {
    const current = () => pending.get(key) === entry && read.shouldApply();
    if (!current()) {
      if (pending.get(key) === entry) pending.delete(key);
      return;
    }
    const applied = await apply(location, current);
    if (!current()) {
      if (pending.get(key) === entry) pending.delete(key);
      return;
    }
    if (!applied) read.fallback();
    entry.timer = setTimeout(() => {
      if (pending.get(key) !== entry) return;
      const next = entry.next;
      entry.next = undefined;
      if (next) void run(key, location, entry, next);
      else pending.delete(key);
    }, delayMs);
  }

  return {
    patch(location: Location, read: Read) {
      const key = keyOf(location);
      const entry = pending.get(key);
      if (entry) {
        entry.next = read;
        return;
      }
      const started: Pending = {};
      pending.set(key, started);
      void run(key, location, started, read);
    },
    clear() {
      for (const entry of pending.values()) clearTimeout(entry.timer);
      pending.clear();
    },
  };
}
