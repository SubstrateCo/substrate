import { clearSavedDrafts, registerSavedDraftReset, savedDraftStorage } from "./saved-drafts";
import { createSavedDraftSession } from "@/components/messaging/composer/saved-draft-session";
import { confirmDiscardDrafts, registerDraftConfirmation } from "@/lib/navigation/unsaved-drafts";
import { expect, mock, test } from "bun:test";

test("sign-out clears live drafts even without a renderer IndexedDB implementation", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  Reflect.deleteProperty(globalThis, "indexedDB");
  const session = createSavedDraftSession(null);
  session.drafts.set("org:c1:channel", "private");
  session.requests.set("org:c1:channel", { id: "retry", body: "private" });
  const stop = registerSavedDraftReset(session.reset);
  try {
    await clearSavedDrafts();
    expect(session.entries()).toEqual([]);
    expect(session.requests.size).toBe(0);
  } finally {
    stop();
    if (descriptor) Object.defineProperty(globalThis, "indexedDB", descriptor);
  }
});

test("a disk failure does not block sign-out and leaves a durable purge marker before any future recovery", async () => {
  const idb = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  const local = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const markers = new Map<string, string>();
  Object.defineProperty(globalThis, "indexedDB", {
    configurable: true,
    value: {
      open: () => {
        throw new Error("disk unavailable");
      },
    },
  });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      setItem: (key: string, value: string) => markers.set(key, value),
      removeItem: (key: string) => markers.delete(key),
      getItem: (key: string) => markers.get(key) ?? null,
    },
  });
  const reset = mock(() => {});
  const stop = registerSavedDraftReset(reset);
  try {
    await clearSavedDrafts();
    expect(reset).toHaveBeenCalledTimes(1);
    expect(markers.get("substrate-saved-drafts-purge")).toBe("1");
    const failure = await savedDraftStorage.load({ userId: "alice", organizationId: "org" }).then(
      () => null,
      (error: Error) => error,
    );
    expect(failure?.message).toBe("disk unavailable");
  } finally {
    stop();
    if (idb) Object.defineProperty(globalThis, "indexedDB", idb);
    else Reflect.deleteProperty(globalThis, "indexedDB");
    if (local) Object.defineProperty(globalThis, "localStorage", local);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test.each(["normal", "retry", "access"])(
  "sign-out serializes one purge and recovers failed cleanup (%s)",
  async (recovery) => {
    const fail = recovery !== "normal";
    const idb = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
    const local = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const markers = new Map<string, string>();
    const rows = new Map<string, unknown>();
    let clears = 0;
    let failClear = false;
    const db = {
      onversionchange: () => {},
      close: () => {},
      transaction: () => {
        const changes: (() => void)[] = [];
        const transaction = {
          oncomplete: () => {},
          onabort: () => {},
          error: new Error("clear failed"),
          objectStore: () => ({
            clear: () => {
              clears++;
              changes.push(() => rows.clear());
            },
            put: (row: { key: string }) => changes.push(() => rows.set(row.key, row)),
            delete: (key: string[]) => changes.push(() => rows.delete(key[2]!)),
            count: () => {
              const request = { result: rows.size, onsuccess: () => {} };
              queueMicrotask(() => request.onsuccess());
              return request;
            },
            index: () => ({
              getAll: () => ({
                get result() {
                  return [...rows.values()];
                },
              }),
            }),
          }),
        };
        queueMicrotask(() => {
          if (failClear && changes.length > 0) {
            failClear = false;
            transaction.onabort();
          } else {
            for (const change of changes) change();
            transaction.oncomplete();
          }
        });
        return transaction;
      },
    };
    Object.defineProperty(globalThis, "indexedDB", {
      configurable: true,
      value: {
        open: () => {
          const request = { result: db, onsuccess: () => {} };
          queueMicrotask(() => request.onsuccess());
          return request;
        },
      },
    });
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        setItem: (key: string, value: string) => markers.set(key, value),
        removeItem: (key: string) => markers.delete(key),
        getItem: (key: string) => markers.get(key) ?? null,
      },
    });
    const scope = { userId: "alice", organizationId: "org" };
    try {
      // First recover a marker left by a previous storage failure.
      await savedDraftStorage.save(scope, { key: "org:old", text: "private" });
      await savedDraftStorage.save(
        { userId: "bob", organizationId: "other" },
        { key: "other:old", text: "unopened account draft" },
      );
      const ask = mock(async (_names: readonly string[]) => false);
      const stopAsk = registerDraftConfirmation(ask);
      try {
        expect(await confirmDiscardDrafts("sign-out", "Alice")).toBe(false);
        expect(ask).toHaveBeenCalledWith([
          "Sign out Alice",
          "Saved message drafts for all accounts in all workspaces on this device, including drafts not open here",
        ]);
      } finally {
        stopAsk();
      }
      clears = 0;
      const queued = savedDraftStorage.load(scope);
      failClear = fail;
      const cleanup = clearSavedDrafts();
      const [read] = await Promise.allSettled([queued, cleanup]);
      expect(read.status).toBe("fulfilled");
      expect(clears).toBe(1);
      expect(markers.has("substrate-saved-drafts-purge")).toBe(fail);
      if (fail) {
        expect(rows.has("org:old")).toBe(true);
        if (recovery === "retry") await clearSavedDrafts();
        else expect(await savedDraftStorage.load(scope)).toEqual([]);
        expect(markers.has("substrate-saved-drafts-purge")).toBe(false);
      }
      expect(rows.size).toBe(0);
      await savedDraftStorage.save(scope, { key: "org:later", text: "new account draft" });
      expect((await savedDraftStorage.load(scope)).map((row) => row.text)).toEqual([
        "new account draft",
      ]);
      expect(clears).toBe(fail ? 2 : 1);
    } finally {
      db.onversionchange();
      if (idb) Object.defineProperty(globalThis, "indexedDB", idb);
      else Reflect.deleteProperty(globalThis, "indexedDB");
      if (local) Object.defineProperty(globalThis, "localStorage", local);
      else Reflect.deleteProperty(globalThis, "localStorage");
    }
  },
);
