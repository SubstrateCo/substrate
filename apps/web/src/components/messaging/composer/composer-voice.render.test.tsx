import { useLayoutEffect } from "react";

import { createDraftStore } from "./draft-store";
import type { WorkspaceReference } from "@/components/messaging/references/entity-reference";
import { appProviders } from "@/components/test-support";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const send = mock(async (_input: { replyToMessageId?: string }) => {});
const upload = mock((_file: File) => Promise.resolve("file"));
const committed = mock(() => {});
let recorded: (file: File, intent: "send") => void;
await mock.module("@/api/files/attachments", () => ({ uploadAttachment: upload }));
await mock.module("@/queries/messaging/messages/messages", () => ({
  useSendMessage: () => ({ mutateAsync: send }),
}));
await mock.module("@/components/voice/use-voice-recording", () => ({
  useVoiceRecording: ({ onRecorded }: { onRecorded: typeof recorded }) => {
    useLayoutEffect(committed);
    recorded = onRecorded;
    return { phase: "idle" };
  },
}));
await mock.module("@/components/feedback/unsaved/unsaved-changes-guard", () => ({
  UnsavedChangesGuard: () => null,
}));

const { Composer } = await import("./composer");
const { ComposerDraftSession } = await import("./composer-draft-context");
const Providers = await appProviders({ scope: { organizationId: "org", userId: "user" } });

function fixture() {
  send.mockClear();
  const voice = Promise.withResolvers<string>();
  const other = Promise.withResolvers<string>();
  const file = new File(["voice"], "voice.webm");
  upload.mockImplementation((input) => (input === file ? voice : other).promise);
  const session = {
    drafts: createDraftStore(),
    references: new Map<string, WorkspaceReference[]>(),
    focus: new Map<string, number>(),
    requests: new Map<string, { id: string; body: string }>(),
    restore: async () => {},
    persist: async () => true,
  };
  const tree = (reply: string) => (
    <Providers>
      <ComposerDraftSession value={session}>
        <Composer conversationId="chat" threadId="thread" label="Reply" replyToMessageId={reply} />
      </ComposerDraftSession>
    </Providers>
  );
  const view = render(tree("first"));
  return { view, tree, voice, other, record: () => act(() => recorded(file, "send")) };
}

test("a voice send keeps its original reply target while uploading", async () => {
  const { view, tree, voice, record } = fixture();
  try {
    record();
    view.rerender(tree("second"));
    await act(async () => voice.resolve("audio"));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]?.[0].replyToMessageId).toBe("first");
  } finally {
    view.unmount();
  }
});

test("a failed companion upload releases voice send so the user can retry", async () => {
  const { view, voice, other, record } = fixture();
  try {
    fireEvent.change(view.getByLabelText("Choose attachment files"), {
      target: { files: [new File(["notes"], "notes.txt")] },
    });
    record();
    await act(async () => voice.resolve("audio"));
    committed.mockClear();
    await act(async () => other.reject(new Error("offline")));
    const retry = await view.findByRole("button", { name: "Retry notes.txt" });
    expect(retry.hasAttribute("disabled")).toBe(false);
    expect(committed).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  } finally {
    view.unmount();
  }
});
