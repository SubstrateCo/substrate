import type { FilePurpose } from "@substrate/contracts/files/input";
import { readResult } from "@substrate/contracts/http-result";

import { Platform } from "react-native";

import { api } from "../client";
import { File } from "expo-file-system";

export interface UploadFile {
  uri: string;
  name: string;
  mimeType: string;
  size: number;
  /** Expo document pickers provide this for web. Native uses the picked URI. */
  file?: globalThis.File;
}

export async function uploadFile(
  file: UploadFile,
  signal?: AbortSignal,
  purpose: FilePurpose = "file",
) {
  const ticket = await readResult(
    api.files.uploads.$post(
      {
        json: {
          purpose,
          filename: file.name,
          contentType: file.mimeType || "application/octet-stream",
          size: file.size,
        },
      },
      { init: { signal } },
    ),
  );
  const headers = storageHeaders(ticket.headers);
  if (Platform.OS === "web" && !file.file)
    throw new Error("Select the file again before uploading.");
  const response =
    Platform.OS === "web"
      ? await fetch(ticket.uploadUrl, {
          method: "PUT",
          headers,
          body: file.file,
          credentials: "omit",
          redirect: "error",
          signal,
        })
      : await new File(file.uri).upload(ticket.uploadUrl, {
          httpMethod: "PUT",
          headers: Object.fromEntries(headers.entries()),
          signal,
        });
  if (response.status < 200 || response.status >= 300)
    throw new Error("Upload failed. Please try again.");
  signal?.throwIfAborted();
  const completed = await readResult(
    api.files.uploads[":id"].complete.$post(
      { param: { id: ticket.uploadId } },
      { init: { signal } },
    ),
  );
  return completed.fileId;
}

function storageHeaders(values: Record<string, string>) {
  const headers = new Headers(values);
  for (const name of ["cookie", "authorization", "origin"]) headers.delete(name);
  return headers;
}
