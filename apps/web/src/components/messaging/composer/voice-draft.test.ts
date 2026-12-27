import { createSavedDraftSession } from "./saved-draft-session";
import { sendSavedDraft } from "./send-saved-draft";
import { captureVoiceDraft } from "./voice-draft";
import type { SavedDraft } from "@/lib/saved-drafts";
import { expect, test } from "bun:test";

test.each([
  ["unchanged", ""],
  ["upload", "typed during upload"],
  ["send", "typed during send"],
  ["retyped", "  recorded message  "],
  ["failed", "  recorded message  "],
])("voice send clears only its captured durable draft (%s)", async (change, expected) => {
  const key = "org:conversation:channel";
  let row: SavedDraft | undefined;
  const session = createSavedDraftSession(
    { userId: "alice", organizationId: "org" },
    {
      load: async () => [],
      save: async (_, draft) => {
        row = structuredClone(draft);
      },
      remove: async () => {
        row = undefined;
      },
    },
  );
  session.drafts.set(key, "  recorded message  ");
  const intent = captureVoiceDraft(session.drafts, key);
  if (change === "upload") session.drafts.set(key, "typed during upload");
  const started = Promise.withResolvers<void>();
  const response = Promise.withResolvers<void>();
  let body: string | undefined;
  const sending = sendSavedDraft({
    draftKey: key,
    ...intent,
    attachmentFileIds: ["voice-file"],
    requests: session.requests,
    persist: (destination) => session.prepareSend(destination, () => true),
    send: async (input) => {
      body = input.body;
      started.resolve();
      await response.promise;
      if (change === "failed") throw new Error("offline");
    },
  }).catch((error: Error) => error);
  await started.promise;
  if (change === "send") session.drafts.set(key, "typed during send");
  if (change === "retyped") {
    session.drafts.set(key, "different");
    session.drafts.set(key, "  recorded message  ");
  }
  response.resolve();
  await sending;
  await session.flush();
  expect(body).toBe("recorded message");
  expect(session.drafts.get(key)).toBe(expected);
  expect(row?.text ?? "").toBe(expected);
});
