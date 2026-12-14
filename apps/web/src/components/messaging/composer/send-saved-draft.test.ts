import { createSavedDraftSession } from "./saved-draft-session";
import { sendSavedDraft } from "./send-saved-draft";
import type { SavedDraft, SavedDraftStorage } from "@/lib/saved-drafts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

const scope = { userId: "alice", organizationId: "org" };
const key = "org:c1:channel";

test("retrying a reply reuses its request ID only for the same target", async () => {
  const requests = new Map<string, NonNullable<SavedDraft["request"]>>();
  const sent: string[] = [];
  for (const replyToMessageId of ["first", "first", "second"]) {
    await rejects(
      sendSavedDraft({
        draftKey: key,
        body: "Yes",
        replyToMessageId,
        attachmentFileIds: [],
        requests,
        persist: async () => true,
        send: async (input) => {
          expect(input).toMatchObject({ body: "Yes", replyToMessageId });
          sent.push(input.requestId);
          throw new Error("offline");
        },
        onSuccess: () => {},
      }),
      /offline/,
    );
  }
  expect(sent[1]).toBe(sent[0]);
  expect(sent[2]).not.toBe(sent[0]);
});

test("sending does not retry or wait for failed writes in another conversation", async () => {
  let unrelatedWrites = 0;
  const session = createSavedDraftSession(scope, {
    load: async () => [],
    save: async (_, value) => {
      if (value.key !== key) {
        unrelatedWrites++;
        throw new Error("unrelated write failed");
      }
    },
    remove: async () => {},
  });
  session.drafts.set("org:c2:channel", "unsaved");
  session.drafts.set(key, "ready");
  let sent = false;
  await sendSavedDraft({
    draftKey: key,
    body: "ready",
    attachmentFileIds: [],
    requests: session.requests,
    persist: (destination) => session.prepareSend(destination, () => true),
    send: async () => {
      sent = true;
    },
    onSuccess: () => {},
  });
  expect(sent).toBe(true);
  expect(unrelatedWrites).toBe(1);
  expect(session.unsavedEntries()).toContainEqual(["org:c2:channel", "unsaved"]);
});

test.each([false, true])(
  "a late send in the same workspace clears only the sent revision (new edit: %s)",
  async (edited) => {
    let row: SavedDraft | undefined;
    const session = createSavedDraftSession(scope, {
      load: async () => [],
      save: async (_, value) => {
        row = structuredClone(value);
      },
      remove: async () => {
        row = undefined;
      },
    });
    session.drafts.set(key, "sent text");
    const sent = session.drafts.capture(key);
    const started = Promise.withResolvers<void>();
    const response = Promise.withResolvers<void>();
    const sending = sendSavedDraft({
      draftKey: key,
      body: "sent text",
      attachmentFileIds: [],
      requests: session.requests,
      persist: (destination) => session.prepareSend(destination, () => true),
      send: () => {
        started.resolve();
        return response.promise;
      },
      onSuccess: () => session.drafts.clear(key, sent),
    });
    await started.promise;
    if (edited) session.drafts.set(key, "new unsent text");
    response.resolve();
    await sending;
    await session.flush();
    expect(session.drafts.get(key)).toBe(edited ? "new unsent text" : "");
    expect(row?.text).toBe(edited ? "new unsent text" : undefined);
    expect(session.requests.size).toBe(0);
  },
);

test("a late send from an unmounted workspace cannot erase its replacement's draft", async () => {
  let row: SavedDraft | undefined;
  const storage: SavedDraftStorage = {
    load: async () => (row ? [structuredClone(row)] : []),
    save: async (_, value) => {
      row = structuredClone(value);
    },
    remove: async () => {
      row = undefined;
    },
  };
  const old = createSavedDraftSession(scope, storage);
  old.drafts.set(key, "sent text");
  const sent = old.drafts.capture(key);
  const started = Promise.withResolvers<void>();
  const response = Promise.withResolvers<void>();
  let mounted = true;
  const sending = sendSavedDraft({
    draftKey: key,
    body: "sent text",
    attachmentFileIds: [],
    requests: old.requests,
    persist: (destination) => old.prepareSend(destination, () => mounted),
    send: () => {
      started.resolve();
      return response.promise;
    },
    onSuccess: () => old.drafts.clear(key, sent),
  });
  await started.promise;
  mounted = false;
  const replacement = createSavedDraftSession(scope, storage);
  await replacement.restore(async () => true);
  replacement.drafts.set(key, "new unsent text");
  await replacement.flush();
  response.resolve();
  await sending;
  await old.flush();
  expect(row?.text).toBe("new unsent text");
});

test("a failed retry-ID commit prevents sending until storage recovers", async () => {
  let fail = true;
  let row: SavedDraft | undefined;
  const session = createSavedDraftSession(scope, {
    load: async () => [],
    save: async (_, value) => {
      if (fail) throw new Error("disk full");
      row = structuredClone(value);
    },
    remove: async () => {},
  });
  session.drafts.set(key, "message");
  let sends = 0;
  const send = () =>
    sendSavedDraft({
      draftKey: key,
      body: "message",
      attachmentFileIds: [],
      requests: session.requests,
      persist: (destination) => session.prepareSend(destination, () => true),
      send: async ({ requestId }) => {
        sends++;
        expect(row?.request?.id).toBe(requestId);
      },
      onSuccess: () => {},
    });
  const failure = await send().then(
    () => null,
    (error: Error) => error,
  );
  expect(failure?.message).toContain("could not be saved");
  expect(sends).toBe(0);
  expect(session.drafts.get(key)).toBe("message");
  fail = false;
  await send();
  expect(sends).toBe(1);
});

test("unmount during the retry-ID commit cancels the send", async () => {
  const commit = Promise.withResolvers<void>();
  const session = createSavedDraftSession(scope, {
    load: async () => [],
    save: async () => commit.promise,
    remove: async () => {},
  });
  session.drafts.set(key, "message");
  let mounted = true;
  let sends = 0;
  const sending = sendSavedDraft({
    draftKey: key,
    body: "message",
    attachmentFileIds: [],
    requests: session.requests,
    persist: (destination) => session.prepareSend(destination, () => mounted),
    send: async () => {
      sends++;
    },
    onSuccess: () => {},
  });
  mounted = false;
  commit.resolve();
  await sending;
  expect(sends).toBe(0);
});

test("sign-out during a send cannot recreate cleared retry metadata", async () => {
  let writes = 0;
  const session = createSavedDraftSession(scope, {
    load: async () => [],
    save: async () => {
      writes++;
    },
    remove: async () => {
      writes++;
    },
  });
  session.drafts.set(key, "private message");
  const started = Promise.withResolvers<void>();
  const response = Promise.withResolvers<void>();
  let completed = false;
  const sending = sendSavedDraft({
    draftKey: key,
    body: "private message",
    attachmentFileIds: [],
    requests: session.requests,
    persist: (destination) => session.prepareSend(destination, () => true),
    send: () => {
      started.resolve();
      return response.promise;
    },
    onSuccess: () => {
      completed = true;
    },
  });
  await started.promise;
  session.reset();
  const before = writes;
  response.resolve();
  await sending;
  expect(writes).toBe(before);
  expect(session.requests.size).toBe(0);
  expect(session.drafts.entries()).toEqual([]);
  expect(completed).toBe(false);
});
