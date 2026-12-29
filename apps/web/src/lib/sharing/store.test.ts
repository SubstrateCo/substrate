import {
  createShareDraftStore,
  type ShareDraft,
  type ShareStorage,
  type ShareTarget,
} from "./store";
import { expect, spyOn, test } from "bun:test";

function fixture() {
  const rows = new Map<string, ShareDraft>();
  const storage: ShareStorage = {
    read: async (id) => structuredClone(rows.get(id)),
    write: async (draft) => {
      rows.set(draft.id, structuredClone(draft));
    },
    remove: async (id) => {
      rows.delete(id);
    },
    clear: async () => rows.clear(),
    list: async () => [...rows.values()].map((row) => structuredClone(row)),
  };
  let queue = Promise.resolve();
  function exclusive<T>(run: () => Promise<T>): Promise<T> {
    const result = queue.then(run);
    queue = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  let now = 100;
  const store = createShareDraftStore(storage, exclusive, () => now);
  return {
    storage,
    store,
    rows,
    expire: () => {
      now += 3_600_001;
    },
  };
}

const target = {
  organizationId: "workspace-a",
  conversationId: crypto.randomUUID(),
  body: "A link",
};

test("keeps an incoming share through login and workspace reload, but binds it to one account", async () => {
  const { store } = fixture();
  const draft = await store.capture("A link");
  expect((await store.claim(draft.id, "alice")).body).toBe("A link");
  await store.saveBody(draft.id, "alice", "A link with a note");
  expect((await store.claim(draft.id, "alice")).body).toBe("A link with a note");
  expect(await store.claim(draft.id, "bob").catch((error: Error) => error)).toMatchObject({
    message: expect.stringContaining("unavailable"),
  });
});

test("expires drafts and clears both claimed and unclaimed content on sign-out", async () => {
  const { store, rows, storage, expire } = fixture();
  const expired = await store.capture("Private link");
  expire();
  expect(await store.claim(expired.id, "alice").catch((error: Error) => error)).toMatchObject({
    message: expect.stringContaining("unavailable"),
  });
  const claimed = await store.capture("Alice's text");
  await store.claim(claimed.id, "alice");
  await store.capture("Waiting for login");
  const list = spyOn(storage, "list");
  const remove = spyOn(storage, "remove");
  await store.clear();
  expect(rows.size).toBe(0);
  expect(list).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
});

test("capture lists metadata once and excludes expired drafts and receipts from the limit", async () => {
  const { store, rows, storage } = fixture();
  const sent = await store.capture("Sent");
  await store.claim(sent.id, "alice");
  await store.deliver(sent.id, "alice", target, async () => ({ id: "message" }));
  for (let i = 0; i < 7; i++) await store.capture("Pending");
  const expired = { ...sent, id: "expired", expiresAt: 0 };
  rows.set(expired.id, expired);
  const list = spyOn(storage, "list");
  const draft = await store.capture("Last slot");
  expect(rows.get(draft.id)?.body).toBe("Last slot");
  expect(rows.has(expired.id)).toBe(false);
  expect(list).toHaveBeenCalledTimes(1);
});

test("does not evict an existing share when the intake queue is full", async () => {
  const { store } = fixture();
  const drafts = await Promise.all(Array.from({ length: 8 }, () => store.capture("Pending")));
  expect(await store.capture("One too many").catch((error: Error) => error)).toMatchObject({
    message: expect.stringContaining("pending"),
  });
  expect((await store.claim(drafts[0]!.id, "alice")).body).toBe("Pending");
});

test("freezes destination, body and request ID after an ambiguous network failure", async () => {
  const { store } = fixture();
  const draft = await store.capture("A link");
  await store.claim(draft.id, "alice");
  const requests: unknown[] = [];
  const send = async (input: ShareTarget & { requestId: string }) => {
    requests.push(input);
    throw new Error("Connection lost after sending");
  };
  expect(
    await store.deliver(draft.id, "alice", target, send).catch((error: Error) => error),
  ).toMatchObject({ message: expect.stringContaining("Connection lost") });
  expect(
    await store
      .deliver(draft.id, "alice", { ...target, organizationId: "workspace-b" }, send)
      .catch((error: Error) => error),
  ).toMatchObject({ message: expect.stringContaining("original") });
  expect(
    await store.saveBody(draft.id, "alice", "Changed").catch((error: Error) => error),
  ).toMatchObject({ message: expect.stringContaining("original") });
  await store.deliver(draft.id, "alice", target, async (input) => {
    requests.push(input);
    return { id: "message-a" };
  });
  expect(requests).toEqual([
    { ...target, requestId: draft.id },
    { ...target, requestId: draft.id },
  ]);
});

test("concurrent submits create one message and scrub the local payload after success", async () => {
  const { store, rows } = fixture();
  const draft = await store.capture("A link");
  await store.claim(draft.id, "alice");
  let sends = 0;
  const send = async () => {
    sends++;
    return { id: "message-a" };
  };
  const receipts = await Promise.all([
    store.deliver(draft.id, "alice", target, send),
    store.deliver(draft.id, "alice", target, send),
  ]);
  expect(sends).toBe(1);
  expect(receipts[0]).toEqual(receipts[1]);
  expect(rows.get(draft.id)).toMatchObject({
    body: "",
    submission: null,
    receipt: { id: "message-a" },
  });
});

test("retrying a file-only share keeps the upload IDs and removes the local file on success", async () => {
  const { store, rows } = fixture();
  const draft = await store.capture("", [new File(["note"], "note.txt", { type: "text/plain" })]);
  await store.claim(draft.id, "alice");
  const destination = { ...target, body: "" };
  let uploads = 0;
  const upload = async () => `file-${++uploads}`;
  expect(
    await store
      .deliver(
        draft.id,
        "alice",
        destination,
        async () => {
          throw new Error("lost response");
        },
        upload,
      )
      .catch((error: Error) => error),
  ).toMatchObject({ message: "lost response" });
  await store.deliver(
    draft.id,
    "alice",
    destination,
    async (input) => {
      expect(input.attachmentFileIds).toEqual(["file-1"]);
      expect(input.requestId).toBe(draft.id);
      return { id: "sent" };
    },
    upload,
  );
  expect(rows.get(draft.id)?.files).toBeUndefined();
});

test("never sends another account's draft", async () => {
  const { store } = fixture();
  const draft = await store.capture("Private");
  await store.claim(draft.id, "alice");
  let sent = false;
  const result = await store
    .deliver(draft.id, "bob", target, async () => {
      sent = true;
      return { id: "wrong" };
    })
    .catch((error: Error) => error);
  expect(result).toMatchObject({ message: expect.stringContaining("unavailable") });
  expect(sent).toBe(false);
});

test("unclaimed shares must be claimed before they can be edited or discarded", async () => {
  const { store, rows } = fixture();
  const draft = await store.capture("Waiting for login");
  for (const operation of [
    () => store.saveBody(draft.id, "alice", "Changed"),
    () => store.discard(draft.id, "alice"),
  ]) {
    expect(await operation().catch((error: Error) => error)).toMatchObject({
      message: expect.stringContaining("unavailable"),
    });
  }
  expect(rows.get(draft.id)?.body).toBe("Waiting for login");
});

test("successful receipts do not fill the pending-share limit", async () => {
  const { store } = fixture();
  for (let index = 0; index < 8; index++) {
    const draft = await store.capture("A link");
    await store.claim(draft.id, "alice");
    await store.deliver(draft.id, "alice", target, async () => ({ id: "message-a" }));
  }
  expect((await store.capture("Another share")).body).toBe("Another share");
});

test("sign-out cleanup cannot be undone by an in-flight send writing its receipt", async () => {
  const { store, rows } = fixture();
  const draft = await store.capture("A link");
  await store.claim(draft.id, "alice");
  const started = Promise.withResolvers<void>();
  const response = Promise.withResolvers<{ id: string }>();
  const sending = store.deliver(draft.id, "alice", target, () => {
    started.resolve();
    return response.promise;
  });
  await started.promise;
  const clearing = store.clear();
  response.resolve({ id: "message-a" });
  await Promise.all([sending, clearing]);
  expect(rows.size).toBe(0);
});
