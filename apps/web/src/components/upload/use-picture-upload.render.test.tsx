import "@/components/test-support";
import type { ImageCropDialogProps } from "./crop/image-crop-dialog";
import { act, renderHook } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

await mock.module("./crop/crop-image", () => ({
  cropImage: async () => new Blob(["picture"], { type: "image/png" }),
}));
const { usePictureUpload } = await import("./use-picture-upload");
type UploadState = Pick<ImageCropDialogProps, "uploading" | "uploadError">;

test("picture upload releases cancellation after a committed request fails", async () => {
  const onUpload = mock((_blob: Blob, options: { onCommit: () => void }) => options.onCommit());
  const initialProps: UploadState = {
    uploading: false,
    uploadError: null,
  };
  const view = renderHook(
    ({ uploading, uploadError }: UploadState) =>
      usePictureUpload({
        file: new File(["picture"], "picture.png"),
        area: null,
        rotation: 0,
        mode: "fit",
        uploading,
        uploadError,
        onUpload,
      }),
    { initialProps },
  );
  try {
    await act(async () => view.result.current.confirm());
    view.rerender({ uploading: true, uploadError: null });
    expect(view.result.current.pending).toBe(true);
    expect(view.result.current.committing).toBe(true);
    view.rerender({ uploading: false, uploadError: new Error("Save failed") });
    expect(view.result.current.pending).toBe(false);
    expect(view.result.current.committing).toBe(false);
    expect(view.result.current.error).toContain("Your crop is still here");
    await act(async () => view.result.current.confirm());
    expect(onUpload).toHaveBeenCalledTimes(2);
  } finally {
    view.unmount();
  }
});
