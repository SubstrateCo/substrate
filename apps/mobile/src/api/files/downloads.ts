import { MAX_FILE_BYTES } from "@substrate/contracts/files/input";
import type { StorageScope } from "@substrate/contracts/files/scope";

import { throwIfAborted } from "./abort";
import { fetchPrivateBytes } from "./bytes";
import { shareTemporaryFile } from "./platform";
import { privateFiles } from "./private-files";
import { safeFilename, sharePrivateFile } from "./resources";
import { attachmentDownloadURL } from "./urls";
import { fetch } from "expo/fetch";

type ShareInput = {
  url: string;
  filename: string;
  mimeType?: string;
  scope: StorageScope;
  signal?: AbortSignal;
};

/** Loads the bytes into private storage, hands them to the share sheet, then deletes them. */
async function loadAndShare(
  { filename, mimeType = "application/octet-stream", scope, signal }: Omit<ShareInput, "url">,
  load: (signal: AbortSignal) => Promise<Uint8Array>,
) {
  const file = await privateFiles.load({
    filename,
    mimeType: "application/octet-stream",
    scope,
    signal,
    load,
  });
  await sharePrivateFile(file, async () => {
    throwIfAborted(signal);
    await shareTemporaryFile(file, safeFilename(filename), mimeType);
  });
}

export function downloadAndShareFile({ url, ...input }: ShareInput) {
  return loadAndShare(input, (requestSignal) =>
    fetchPrivateBytes(attachmentDownloadURL(url), requestSignal),
  );
}

/**
 * Shares a file from a short-lived signed storage URL that the server issued for it. The URL
 * carries its own authorization, so no session cookie goes to storage.
 */
export function downloadAndShareSignedFile({ url, ...input }: ShareInput) {
  return loadAndShare(input, async (requestSignal) => {
    const response = await fetch(url, { credentials: "omit", signal: requestSignal });
    if (!response.ok) throw new Error("The file could not be downloaded.");
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > MAX_FILE_BYTES) throw new Error("This file exceeds the download limit.");
    return bytes;
  });
}
