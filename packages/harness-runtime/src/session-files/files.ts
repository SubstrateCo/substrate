import type { JsonObject, ToolCallResult } from "@substrate/contracts/harness-runtime";

import { safeId, safePath } from "../paths.ts";
import { constants } from "node:fs";
import { open, writeFile } from "node:fs/promises";
import { basename } from "node:path";

type Download = NonNullable<Extract<ToolCallResult, { success: true }>["download"]>;
export type SavedDownload = JsonObject & { path: string };

export async function readSessionFile(folder: string, path: string, maxBytes: number) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new Error("Invalid file size limit.");
  const resolved = await safePath(folder, path);
  const file = await open(resolved, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size < 1 || stat.size > maxBytes)
      throw new Error("Select a nonempty regular file within the size limit.");
    const bytes = Buffer.alloc(Math.min(stat.size + 1, maxBytes + 1));
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await file.read(bytes, length, bytes.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length !== stat.size) throw new Error("The file changed while it was being read.");
    return { filename: basename(resolved), bytes: bytes.subarray(0, length) };
  } finally {
    await file.close();
  }
}

function safeFilename(filename: string) {
  const name = filename
    .replace(/[^\w .()-]/g, "_")
    .replace(/^[ .]+|[ .]+$/g, "")
    .slice(0, 120);
  return name || "file";
}

export async function saveDownload(
  folder: string,
  turnId: string,
  download: Download,
  data: JsonObject,
): Promise<SavedDownload> {
  const path = `.substrate/files/${safeId(turnId)}/${safeId(download.id)}-${safeFilename(download.filename)}`;
  await writeFile(
    await safePath(folder, path, false, true),
    Buffer.from(download.base64, "base64"),
    {
      mode: 0o600,
    },
  );
  return { ...data, path };
}
