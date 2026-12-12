import "@/components/test-support";
import { uploadLimit } from "@substrate/contracts/files/input";
import { ApiError } from "@substrate/contracts/http-result";

import { useAttachmentUploads } from "./use-attachment-uploads";
import * as attachments from "@/api/files/attachments";
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, spyOn, test } from "bun:test";
import { Effect, ManagedRuntime } from "effect";
import { TestClock } from "effect/testing";

for (const status of [403, 503]) {
  test(`an attachment PUT with status ${status} ${status === 503 ? "retries once" : "fails immediately"}`, async () => {
    const runtime = ManagedRuntime.make(TestClock.layer());
    const attempts: XMLHttpRequest[] = [];
    const send = spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (
      this: XMLHttpRequest,
    ) {
      attempts.push(this);
      Object.defineProperty(this, "status", { value: status });
      this.dispatchEvent(new ProgressEvent("load"));
    });
    try {
      await runtime.runPromise(TestClock.setTime(0));
      const transfer = attachments.putAttachment(
        { uploadUrl: "https://storage.example.test/object", headers: {} },
        new File(["content"], "notes.txt"),
        () => {},
      );
      const result = runtime.runPromise(Effect.isFailure(transfer));
      await runtime.runPromise(TestClock.adjust("5 seconds"));
      expect(await result).toBe(true);
      expect(attempts).toHaveLength(status === 503 ? 2 : 1);
    } finally {
      send.mockRestore();
      await runtime.dispose();
    }
  });
}

test("removed and cleared attachments cannot start from the queue or finish a later draft", async () => {
  const active = new Map<string, AbortSignal>();
  const pending = Promise.withResolvers<string>();
  const upload = spyOn(attachments, "uploadAttachment").mockImplementation((file, signal) => {
    active.set(file.name, signal);
    return pending.promise;
  });
  const view = renderHook(() => useAttachmentUploads(uploadLimit("trial")));
  try {
    act(() =>
      view.result.current.add(["a", "b", "c", "d", "e"].map((name) => new File(["x"], name))),
    );
    await waitFor(() => expect(active.size).toBe(3));
    act(() => {
      view.result.current.remove(view.result.current.items[3]!.id);
      view.result.current.remove(view.result.current.items[0]!.id);
    });
    await waitFor(() => expect(active.has("e")).toBe(true));
    expect(active.has("d")).toBe(false);
    expect(active.get("a")?.aborted).toBe(true);
    act(() => view.result.current.clear());
    await waitFor(() => expect([...active.values()].every((signal) => signal.aborted)).toBe(true));
    await act(async () => {
      pending.resolve("old");
      await pending.promise;
    });
    expect(view.result.current.items).toEqual([]);
    expect(view.result.current.fileIds).toEqual([]);
  } finally {
    view.unmount();
    upload.mockRestore();
  }
});

for (const userMessage of [undefined, "Delete files before uploading more."]) {
  test(`a quota failure shows ${userMessage ? "the server's recovery advice" : "the storage-specific fallback"} and leaves the attachment failed`, async () => {
    const upload = spyOn(attachments, "uploadAttachment").mockRejectedValue(
      new ApiError("STORAGE_QUOTA_EXCEEDED", "Quota exceeded", 413, { userMessage }),
    );
    const view = renderHook(() => useAttachmentUploads(uploadLimit("trial")));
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
