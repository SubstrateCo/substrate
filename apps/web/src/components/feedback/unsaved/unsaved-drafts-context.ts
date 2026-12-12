import { createContext, useContext, useLayoutEffect } from "react";

import { createStoreListeners } from "@/lib/store-listeners";

type Draft = { key: string };

export function createDrafts() {
  let entries: readonly Draft[] = [];
  let keys: readonly string[] = [];
  const { subscribe, notify } = createStoreListeners();
  const update = (next: readonly Draft[]) => {
    entries = next;
    keys = next.map((entry) => entry.key);
    notify();
  };
  return {
    subscribe,
    snapshot: () => keys,
    register(draft: Draft) {
      update([...entries, draft]);
      return () => update(entries.filter((entry) => entry !== draft));
    },
  };
}

export const Drafts = createContext<ReturnType<typeof createDrafts> | null>(null);

export function useRegisterDraft(key: string, dirty: boolean) {
  const drafts = useContext(Drafts);
  useLayoutEffect(() => {
    if (dirty) return drafts?.register({ key });
  }, [drafts, key, dirty]);
}
