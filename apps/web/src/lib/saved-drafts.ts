import type { WorkspaceIdentity } from "@substrate/contracts/workspace";

import { z } from "zod";

export type SavedDraft = {
  key: string;
  text: string;
  request?: { id: string; body: string };
};

export type SavedDraftStorage = {
  load: (scope: WorkspaceIdentity) => Promise<SavedDraft[]>;
  save: (scope: WorkspaceIdentity, draft: SavedDraft) => Promise<void>;
  remove: (scope: WorkspaceIdentity, key: string) => Promise<void>;
};

// This database is deliberately separate from the disposable workspace/query cache.
const databaseName = "substrate-saved-drafts";
const purgeMarker = "substrate-saved-drafts-purge";
let purgeRequired = false;
let database: Promise<IDBDatabase> | undefined;
let queue: Promise<unknown> = Promise.resolve();
const resets = new Set<() => void>();
const savedDraftRecord = z.object({
  userId: z.string(),
  organizationId: z.string(),
  key: z.string(),
  text: z.string(),
  request: z.object({ id: z.string(), body: z.string() }).optional().catch(undefined),
});

function openDatabase() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    let blocked = false;
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore("drafts", {
        keyPath: ["userId", "organizationId", "key"],
      });
      store.createIndex("scope", ["userId", "organizationId"]);
    };
    request.onsuccess = () => {
      if (blocked) {
        request.result.close();
        return;
      }
      request.result.onversionchange = () => {
        request.result.close();
        database = undefined;
      };
      resolve(request.result);
    };
    request.onerror = () => {
      database = undefined;
      reject(request.error);
    };
    request.onblocked = () => {
      blocked = true;
      database = undefined;
      reject(new Error("Saved draft storage is blocked"));
    };
  }).catch((error) => {
    database = undefined;
    throw error;
  });
  return database;
}

function markPurge(required: boolean) {
  purgeRequired = required;
  try {
    if (required) localStorage.setItem(purgeMarker, "1");
    else localStorage.removeItem(purgeMarker);
  } catch {
    // A denied storage API must not prevent sign-out. Keep the in-process marker.
  }
}

function mustPurge() {
  if (purgeRequired) return true;
  try {
    return localStorage.getItem(purgeMarker) === "1";
  } catch {
    return false;
  }
}

function commit(db: IDBDatabase, change: (store: IDBObjectStore) => void) {
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction("drafts", "readwrite", { durability: "strict" });
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    transaction.onerror = () => reject(transaction.error);
    change(transaction.objectStore("drafts"));
  });
}

async function readyDatabase() {
  const db = await openDatabase();
  if (mustPurge()) {
    // If sign-out hit a disk error, never expose the old records on the next login.
    await commit(db, (store) => void store.clear());
    markPurge(false);
  }
  return db;
}

function serialized<T>(run: () => Promise<T>): Promise<T> {
  const result = queue.then(run);
  queue = result.catch(() => {});
  return result;
}

function write(change: (store: IDBObjectStore) => void) {
  return serialized(async () => {
    const db = await readyDatabase();
    await commit(db, change);
  });
}

export const savedDraftStorage: SavedDraftStorage = {
  load: (scope) =>
    serialized(async () => {
      const db = await readyDatabase();
      return new Promise<SavedDraft[]>((resolve, reject) => {
        const transaction = db.transaction("drafts", "readonly");
        const request = transaction
          .objectStore("drafts")
          .index("scope")
          .getAll([scope.userId, scope.organizationId]);
        transaction.oncomplete = () => {
          // A corrupt local record must not replace a usable editor value.
          const rows: SavedDraft[] = [];
          for (const input of request.result) {
            const parsed = savedDraftRecord.safeParse(input);
            if (!parsed.success) continue;
            const row = parsed.data;
            const sameScope =
              row.userId === scope.userId && row.organizationId === scope.organizationId;
            if (sameScope && row.key.startsWith(`${scope.organizationId}:`)) rows.push(row);
          }
          resolve(rows);
        };
        transaction.onabort = () => reject(transaction.error);
        transaction.onerror = () => reject(transaction.error);
      });
    }),
  save: (scope, draft) => write((store) => void store.put({ ...scope, ...draft })),
  remove: (scope, key) =>
    write((store) => void store.delete([scope.userId, scope.organizationId, key])),
};

/** Sign-out clears every workspace, including drafts that have not been opened. */
export async function hasSavedDrafts() {
  if (!("indexedDB" in globalThis)) return false;
  return serialized(async () => {
    const db = await readyDatabase();
    return new Promise<boolean>((resolve, reject) => {
      const request = db.transaction("drafts").objectStore("drafts").count();
      request.onsuccess = () => resolve(request.result > 0);
      request.onerror = () => reject(request.error);
    });
  }).catch(() => true);
}

export function registerSavedDraftReset(reset: () => void) {
  resets.add(reset);
  return () => {
    resets.delete(reset);
  };
}

/** Sign-out must await this before disposing private application state. */
export async function clearSavedDrafts() {
  for (const reset of resets) reset();
  if (!("indexedDB" in globalThis)) return;
  await serialized(async () => {
    // Earlier queued work cannot consume this operation's recovery marker.
    markPurge(true);
    try {
      const db = await openDatabase();
      await commit(db, (store) => void store.clear());
      markPurge(false);
    } catch {
      // Sign-out still proceeds. Keep recovery pending until a later purge commits.
    }
  });
}
