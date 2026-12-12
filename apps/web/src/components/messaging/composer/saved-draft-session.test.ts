import { referenceTokenPattern } from "@substrate/contracts/messaging/references";
import type { WorkspaceIdentity } from "@substrate/contracts/workspace";

import { createSavedDraftSession } from "./saved-draft-session";
import {
  leaveDocument,
  registerDraftConfirmation,
  registerDraftSource,
} from "@/lib/navigation/unsaved-drafts";
import type { SavedDraft, SavedDraftStorage } from "@/lib/saved-drafts";
import { expect, test } from "bun:test";

const scope = { userId: "alice", organizationId: "org" };
const key = "org:c1:channel";
const taskId = "11111111-1111-4111-8111-111111111111";
const text = `Discuss @[task:${taskId}]`;

function localDisk() {
  const rows = new Map<string, SavedDraft>();
  const id = (scope: WorkspaceIdentity, key: string) => JSON.stringify([scope, key]);
  const storage: SavedDraftStorage = {
    load: async (scope) =>
      [...rows].flatMap(([key, row]) =>
        key.startsWith(`[${JSON.stringify(scope)},`) ? [row] : [],
      ),
    save: async (scope, row) => {
      rows.set(id(scope, row.key), structuredClone(row));
    },
    remove: async (scope, key) => {
      rows.delete(id(scope, key));
    },
  };
  return storage;
}

test("restarting restores conversation and thread tokens and retry IDs only for the same account and organization", async () => {
  const disk = localDisk();
  const first = createSavedDraftSession(scope, disk);
  first.drafts.set(key, text);
  first.drafts.set("org:c2:thread", "Unsent reply");
  first.requests.set(key, { id: "retry-id", body: JSON.stringify([text, []]) });
  await first.flush();

  const restarted = createSavedDraftSession(scope, disk);
  await restarted.restore(async () => true);
  expect(restarted.drafts.entries()).toEqual([
    [key, text],
    ["org:c2:thread", "Unsent reply"],
  ]);
  expect(restarted.requests.get(key)?.id).toBe("retry-id");
  const tokens = [...restarted.drafts.get(key)!.matchAll(referenceTokenPattern)];
  expect(tokens.map((token) => [token[1], token[2]])).toEqual([["task", taskId]]);
  expect(restarted.references.size).toBe(0);
  expect(restarted.unsavedEntries()).toEqual([]);

  for (const other of [
    { ...scope, userId: "bob" },
    { ...scope, organizationId: "other-org" },
  ]) {
    const session = createSavedDraftSession(other, disk);
    await session.restore(async () => true);
    expect(session.drafts.entries()).toEqual([]);
    expect(session.requests.size).toBe(0);
  }
});

test.each([true, false])(
  "late recovery (access %s) cannot erase a newer draft",
  async (allowed) => {
    const disk = localDisk();
    await disk.save(scope, { key, text: "old", request: { id: "old-request", body: "old" } });
    const verify = Promise.withResolvers<boolean>();
    const checking = Promise.withResolvers<void>();
    const session = createSavedDraftSession(scope, disk);
    const recovered = session.restore(() => {
      checking.resolve();
      return verify.promise;
    });
    await checking.promise;
    session.drafts.set(key, "new");
    verify.resolve(allowed);
    await recovered;
    await session.flush();
    expect(session.drafts.get(key)).toBe("new");
    expect(session.requests.has(key)).toBe(false);
    expect((await disk.load(scope))[0]?.text).toBe("new");
  },
);

test("revocation purges unopened drafts and wins against an earlier successful access check", async () => {
  const disk = localDisk();
  await disk.save(scope, { key, text: "private", request: { id: "retry", body: "private" } });
  const verify = Promise.withResolvers<boolean>();
  const checking = Promise.withResolvers<void>();
  const session = createSavedDraftSession(scope, disk);
  const recovered = session.restore(() => {
    checking.resolve();
    return verify.promise;
  });
  await checking.promise;
  session.keep(() => false);
  verify.resolve(true);
  await recovered;
  expect(session.drafts.get(key)).toBeUndefined();
  expect(session.requests.size).toBe(0);
  expect(await disk.load(scope)).toEqual([]);
});

test("denied recovery deletes durable private text without exposing it to the composer", async () => {
  const disk = localDisk();
  await disk.save(scope, { key, text: "private" });
  const session = createSavedDraftSession(scope, disk);
  await session.restore(async () => false);
  expect(session.entries()).toEqual([]);
  expect(await disk.load(scope)).toEqual([]);
});

test("sign-out reset blocks late hydration and clears mounted text and retry metadata", async () => {
  const disk = localDisk();
  await disk.save(scope, { key, text: "old" });
  const verify = Promise.withResolvers<boolean>();
  const checking = Promise.withResolvers<void>();
  const session = createSavedDraftSession(scope, disk);
  const recovered = session.restore(() => {
    checking.resolve();
    return verify.promise;
  });
  await checking.promise;
  session.drafts.set("org:c2:channel", "new");
  session.requests.set("org:c2:channel", { id: "request", body: "new" });
  session.reset();
  verify.resolve(true);
  await recovered;
  expect(session.entries()).toEqual([]);
  expect(session.requests.size).toBe(0);
});

test("switching account or organization cancels recovery without deleting the previous scope's drafts", async () => {
  const disk = localDisk();
  await disk.save(scope, { key, text: "previous account's draft" });
  const verify = Promise.withResolvers<boolean>();
  const checking = Promise.withResolvers<void>();
  const session = createSavedDraftSession(scope, disk);
  const controller = new AbortController();
  const recovered = session.restore(() => {
    checking.resolve();
    return verify.promise;
  }, controller.signal);
  await checking.promise;
  controller.abort();
  // A late access response from a changed session must not erase the old scope.
  verify.resolve(false);
  await recovered;
  expect(session.entries()).toEqual([]);
  expect((await disk.load(scope))[0]?.text).toBe("previous account's draft");
});

test("typing during a slow draft commit costs one trailing write with the latest text and request", async () => {
  const disk = localDisk();
  const blocked = Promise.withResolvers<void>();
  let writes = 0;
  const session = createSavedDraftSession(scope, {
    ...disk,
    save: async (...args) => {
      writes++;
      await blocked.promise;
      await disk.save(...args);
    },
  });
  for (let index = 1; index <= 20; index++) session.drafts.set(key, text.slice(0, index));
  const request = { id: "pending", body: "fingerprint" };
  session.requests.set(key, request);
  blocked.resolve();
  await session.flush();
  expect(writes).toBe(2);
  expect(await disk.load(scope)).toEqual([{ key, text: text.slice(0, 20), request }]);
  expect(session.unsavedEntries()).toEqual([]);
});

test("failed local writes stay guarded; a successful retry makes reload safe", async () => {
  const disk = localDisk();
  let fail = true;
  const session = createSavedDraftSession(scope, {
    ...disk,
    save: async (...args) => {
      if (fail) throw new Error("disk full");
      await disk.save(...args);
    },
  });
  session.drafts.set(key, "must not lose this");
  await session.flush();
  expect(session.unsavedEntries()).toEqual([[key, "must not lose this"]]);
  fail = false;
  await session.flush();
  expect(session.unsavedEntries()).toEqual([]);
  expect((await disk.load(scope))[0]?.text).toBe("must not lose this");
});

test("a failed offline access check leaves the durable copy untouched and undisclosed", async () => {
  const disk = localDisk();
  await disk.save(scope, { key, text: "recover after reconnect" });
  const session = createSavedDraftSession(scope, disk);
  const failure = await session
    .restore(async () => {
      throw new Error("offline");
    })
    .then(
      () => null,
      (error: Error) => error,
    );
  expect(failure?.message).toBe("offline");
  expect(session.entries()).toEqual([]);
  expect((await disk.load(scope))[0]?.text).toBe("recover after reconnect");
});

test("reload refuses to lose an unrecoverable draft, then allows leaving after the disk recovers", async () => {
  const disk = localDisk();
  let fail = true;
  const session = createSavedDraftSession(scope, {
    ...disk,
    save: async (...args) => {
      if (fail) throw new Error("disk full");
      await disk.save(...args);
    },
  });
  session.drafts.set(key, "keep editing");
  const stop = registerDraftSource(session);
  const stopAsk = registerDraftConfirmation(async () => false);
  let reloaded = false;
  const location = {
    reload: () => {
      reloaded = true;
    },
    assign: () => {},
  };
  try {
    expect(await leaveDocument(null, undefined, location)).toBe(false);
    expect(reloaded).toBe(false);
    expect(session.drafts.get(key)).toBe("keep editing");
    fail = false;
    expect(await leaveDocument(null, undefined, location)).toBe(true);
    expect(reloaded).toBe(true);
    expect((await disk.load(scope))[0]?.text).toBe("keep editing");
  } finally {
    stopAsk();
    stop();
  }
});
