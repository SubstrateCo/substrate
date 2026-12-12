import { clearSavedDrafts, registerSavedDraftReset, savedDraftStorage } from "./saved-drafts";
import { createSavedDraftSession } from "@/components/messaging/composer/saved-draft-session";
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
