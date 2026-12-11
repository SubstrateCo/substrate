import "@/components/test-support";
import { ApiError } from "@substrate/contracts/http-result";

import { useAttachmentUploads } from "./use-attachment-uploads";
import * as attachments from "@/api/files/attachments";
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, spyOn, test } from "bun:test";

for (const userMessage of [undefined, "Delete files before uploading more."]) {
  test(`a quota failure shows ${userMessage ? "the server's recovery advice" : "the storage-specific fallback"} and leaves the attachment failed`, async () => {
    const upload = spyOn(attachments, "uploadAttachment").mockRejectedValue(
      new ApiError("STORAGE_QUOTA_EXCEEDED", "Quota exceeded", 413, { userMessage }),
    );
    const view = renderHook(() => useAttachmentUploads());
    try {
      act(() => {
        view.result.current.add([new File(["content"], "notes.txt", { type: "text/plain" })]);
      });
      await waitFor(() => expect(view.result.current.items[0]?.status).toBe("failed"));
      expect(view.result.current.error).toBe(
        userMessage ?? "The workspace is out of file storage.",
      );
      expect(view.result.current.ready).toBe(false);
      expect(view.result.current.fileIds).toEqual([]);
    } finally {
      view.unmount();
      upload.mockRestore();
    }
  });
}
