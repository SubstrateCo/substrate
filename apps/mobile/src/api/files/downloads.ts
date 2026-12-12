import { MAX_UPLOAD_BYTES, type StorageScope } from "@substrate/contracts/files/input";
import { readResult } from "@substrate/contracts/http-result";

import { authenticatedFetch } from "../client";
import { shareTemporaryFile } from "./platform";
import { privateFiles } from "./private-files";
import { safeFilename, sharePrivateFile } from "./resources";
import { attachmentDownloadURL } from "./urls";

export async function downloadAndShareFile({
  url,
  filename,
  mimeType = "application/octet-stream",
  scope,
  signal,
}: {
  url: string;
  filename: string;
  mimeType?: string;
  scope: StorageScope;
  signal?: AbortSignal;
}) {
  const file = await privateFiles.load({
    filename,
    mimeType: "application/octet-stream",
    scope,
    signal,
    load: async (requestSignal) => {
      const response = await authenticatedFetch(attachmentDownloadURL(url), {
        signal: requestSignal,
      });
      if (!response.ok) await readResult<never>(Promise.resolve(response));
      if (!response.body || !response.ok) throw new Error("The file could not be downloaded.");
      if (Number(response.headers.get("content-length")) > MAX_UPLOAD_BYTES) {
        await response.body.cancel();
        throw new Error("This file exceeds the download limit.");
      }
      return response.body;
    },
  });
  await sharePrivateFile(file, async () => {
    signal?.throwIfAborted();
    await shareTemporaryFile(file, safeFilename(filename), mimeType);
  });
}
