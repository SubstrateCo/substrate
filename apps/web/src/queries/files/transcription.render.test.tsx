import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { queryKeys } from "@/queries/keys";
import { act, renderHook } from "@testing-library/react";
import { expect, mock, spyOn, test } from "bun:test";

const downloadError = new Error("Download failed");
const download = mock(async () => {
  throw downloadError;
});
const claim = mock(async () => Response.json({ success: true, data: { started: true } }));
const release = mock(async () => Response.json({ success: true, data: null }));
await mock.module("@/api/client", () => ({
  api: {
    files: {
      attachments: {
        messages: {
          transcription: {
            $post: claim,
            $put: release,
          },
          content: { $get: download },
        },
      },
    },
  },
}));
const { useTranscribeAttachment } = await import("./transcription");

test.each(["released", "release failed", "cancel failed", "unmounted before start"] as const)(
  "preserves the transcription outcome during cleanup: %s",
  async (outcome) => {
    const target = {
      organizationId: "org",
      conversationId: "c",
      messageId: "m",
      attachmentId: "a",
    };
    const unused = async (): Promise<never> => {
      throw new Error("Unexpected native call");
    };
    const cancel = mock(async () => {});
    const bridge = {
      get: unused,
      setEnabled: unused,
      start: unused,
      finish: unused,
      cancel,
      transcribe: unused,
      onChange: () => () => {},
    };
    release.mockClear();
    if (outcome === "release failed") release.mockRejectedValueOnce(new Error("private details"));
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const client = new QueryClient();
    const source = queryKeys.taskSourceAttachments("org", "project", "task");
    const foreign = queryKeys.taskSourceAttachments("other", "project", "task");
    const unrelated = queryKeys.taskSourceAttachments("org", "project", "other");
    for (const key of [source, foreign, unrelated])
      client.setQueryData(key, { source: { messageId: key === unrelated ? "other" : "m" } });
    const hook = renderHook(() => useTranscribeAttachment(target, bridge, 1), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    try {
      if (outcome === "unmounted before start") {
        claim.mockClear();
        const pending = hook.result.current.mutateAsync();
        hook.unmount();
        await pending;
        expect(claim).not.toHaveBeenCalled();
        return;
      }
      await act(async () => {
        if (outcome === "cancel failed") {
          cancel.mockRejectedValueOnce(new Error("private details"));
          download.mockImplementationOnce(async () => {
            hook.unmount();
            throw downloadError;
          });
          await hook.result.current.mutateAsync();
          expect(cancel).toHaveBeenCalledTimes(1);
        } else {
          expect(await hook.result.current.mutateAsync().catch((error: Error) => error)).toBe(
            downloadError,
          );
        }
      });
      expect(release).toHaveBeenCalledTimes(1);
      expect(client.getQueryState(source)?.isInvalidated).toBe(true);
      expect(client.getQueryState(foreign)?.isInvalidated).toBe(false);
      expect(client.getQueryState(unrelated)?.isInvalidated).toBe(false);
      expect(release).toHaveBeenCalledWith({
        json: { ...target, requestId: expect.any(String), text: null },
      });
      const warnings = {
        released: [],
        "release failed": [["Could not release the transcription claim."]],
        "cancel failed": [["Could not cancel the desktop transcription."]],
      };
      expect(warn.mock.calls).toEqual(warnings[outcome]);
    } finally {
      hook.unmount();
      client.clear();
      warn.mockRestore();
    }
  },
);
