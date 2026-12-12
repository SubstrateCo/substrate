import type { WorkspaceIdentity } from "@substrate/contracts/workspace";

import type { WorkspaceReference } from "../references/entity-reference";
import { createDraftStore } from "./draft-store";
import { savedDraftStorage, type SavedDraftStorage, type SavedDraft } from "@/lib/saved-drafts";

class SendRequests extends Map<string, { id: string; body: string }> {
  constructor(private readonly changed: (key: string) => void) {
    super();
  }
  override set(key: string, value: { id: string; body: string }) {
    super.set(key, value);
    this.changed(key);
    return this;
  }
  override delete(key: string) {
    const deleted = super.delete(key);
    if (deleted) this.changed(key);
    return deleted;
  }
}

export function createSavedDraftSession(
  scope: WorkspaceIdentity | null,
  storage: SavedDraftStorage = savedDraftStorage,
) {
  let stopped = false;
  let restoring = false;
  const dirty = new Map<string, number>();
  let revision = 0;
  const pending = new Map<string, Promise<void>>();
  const revoked = new Set<string>();
  const storedKeys = new Set<string>();
  const accessPolicies: ((key: string) => boolean)[] = [];
  let loading = true;
  const persist = (key: string) => {
    if (stopped || restoring) return;
    dirty.set(key, ++revision);
    if (!scope || !key.startsWith(`${scope.organizationId}:`)) return;
    if (!pending.has(key)) pending.set(key, saveLatest(scope, key));
  };
  async function saveLatest(destination: WorkspaceIdentity, key: string) {
    while (!stopped && dirty.has(key)) {
      const version = dirty.get(key);
      const text = drafts.get(key);
      const request = requests.get(key);
      const record: SavedDraft = { key, text: text ?? "" };
      if (request) record.request = request;
      try {
        if (!text && !request) await storage.remove(destination, key);
        else await storage.save(destination, record);
        if (dirty.get(key) === version) dirty.delete(key);
      } catch {
        // Keep failed edits dirty for the next flush. A newer edit gets its own attempt.
        if (dirty.get(key) === version) break;
      }
    }
    pending.delete(key);
  }
  const drafts = createDraftStore(persist);
  const references = new Map<string, WorkspaceReference[]>();
  const requests = new SendRequests(persist);
  const reset = () => {
    stopped = true;
    references.clear();
    requests.clear();
    drafts.keep(() => false);
    dirty.clear();
  };
  const flush = async () => {
    await Promise.all(pending.values());
    for (const key of dirty.keys()) persist(key);
    await Promise.all(pending.values());
  };
  return {
    drafts,
    references,
    requests,
    reset,
    keep: (accessible: (key: string) => boolean) => {
      if (loading) accessPolicies.push(accessible);
      for (const key of new Set([
        ...storedKeys,
        ...drafts.entries().map(([key]) => key),
        ...requests.keys(),
        ...references.keys(),
      ])) {
        if (!accessible(key)) {
          revoked.add(key);
          references.delete(key);
          requests.delete(key);
          if (scope && storedKeys.delete(key)) {
            // Include unopened drafts whose access check is still in flight.
            void storage.remove(scope, key).catch(() => {
              dirty.set(key, ++revision);
            });
          }
        }
      }
      drafts.keep(accessible);
    },
    restore: async (accessible: (key: string) => Promise<boolean>, signal?: AbortSignal) => {
      const cancelled = () => stopped || signal?.aborted === true;
      if (!scope || cancelled()) return;
      const rows = await storage.load(scope);
      if (cancelled()) return;
      for (const row of rows) {
        storedKeys.add(row.key);
        if (accessPolicies.some((accessible) => !accessible(row.key))) revoked.add(row.key);
      }
      loading = false;
      accessPolicies.length = 0;
      await Promise.all(
        rows.map(async (row) => {
          if (cancelled() || drafts.capture(row.key).revision !== 0) return;
          const allowed = await accessible(row.key);
          // A late denial belongs to the row we loaded, not a more recent edit.
          if (cancelled() || drafts.capture(row.key).revision !== 0) return;
          if (!allowed || revoked.has(row.key)) {
            await storage.remove(scope, row.key);
            return;
          }
          restoring = true;
          try {
            // Tokens in text retain kind and record IDs. Do not restore stale reference
            // labels/links: those can expose metadata whose access has since changed.
            if (row.request) requests.set(row.key, row.request);
            drafts.restore(row.key, row.text);
          } finally {
            restoring = false;
          }
        }),
      );
    },
    entries: drafts.entries,
    unsavedEntries: () =>
      [...dirty.keys()].map((key): [string, string] => [key, drafts.get(key) ?? ""]),
    flush,
    prepareSend: async (key: string, current: () => boolean) => {
      const cancelled = () => stopped || !current();
      if (cancelled()) return false;
      await pending.get(key);
      if (cancelled()) return false;
      if (dirty.has(key)) {
        persist(key);
        await pending.get(key);
      }
      if (cancelled()) return false;
      if (dirty.has(key)) throw new Error("Your message draft could not be saved. Try again.");
      return current();
    },
  };
}
