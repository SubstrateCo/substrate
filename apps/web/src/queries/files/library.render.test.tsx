import "@/components/test-support";
import type { FileSource } from "@substrate/contracts/files/attachments";
import type { LibraryRecord } from "@substrate/contracts/files/library";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const saved: LibraryRecord = {
  entityId: "saved-file",
  entityType: "file",
  name: "report.md",
  parentFolderId: null,
  accessEntityId: "saved-file",
  level: "edit",
  archived: false,
  contentType: "text/markdown",
  size: 3,
  file: { type: "file_record", recordId: "saved-file" },
  createdAt: "2026-12-10T09:00:00.000Z",
  updatedAt: "2026-12-17T09:00:00.000Z",
};
const api = { ...(await import("@/api/files/library")) };
await mock.module("@/api/files/library", () => ({
  ...api,
  saveLibraryFile: async () => saved,
}));
const { filePreviewOptions, useFileLibraryMutations } = await import("./library");

afterEach(cleanup);

test.each([
  { type: "uploaded_file", fileId: "upload" },
  { type: "file_record", recordId: "source-file" },
  { type: "message_attachment", messageId: "source-message", attachmentId: "attachment" },
] satisfies FileSource[])(
  "saving from $type invalidates the overwritten file's cached preview",
  async (file) => {
    const client = new QueryClient();
    const preview = filePreviewOptions("org", saved.entityId).queryKey;
    const unrelated = [
      filePreviewOptions("org", "other-file").queryKey,
      filePreviewOptions("other", saved.entityId).queryKey,
    ];
    for (const key of [preview, ...unrelated])
      client.setQueryData(key, { text: "old", truncated: false, image: false });
    const hook = renderHook(() => useFileLibraryMutations("org"), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    try {
      await act(async () => {
        await hook.result.current.save.mutateAsync({
          requestId: crypto.randomUUID(),
          file,
          name: saved.name,
          parentFolderId: null,
          overwrite: true,
        });
      });
      expect(client.getQueryState(preview)?.isInvalidated).toBe(true);
      for (const key of unrelated) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    } finally {
      hook.unmount();
      client.clear();
    }
  },
);
