import {
  FileReadError,
  type FileReadFailure,
  type JsonObject,
  type ToolCallResult,
} from "@substrate/contracts/harness-runtime";

import { HarnessError } from "../errors.ts";
import { runtimeLimits } from "../limits.ts";
import { safeId, safePath } from "../paths.ts";
import { constants } from "node:fs";
import { open, realpath, writeFile } from "node:fs/promises";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";

const { filenameMaxCharacters } = runtimeLimits.files;

type Download = NonNullable<Extract<ToolCallResult, { success: true }>["download"]>;
export type SavedDownload = JsonObject & { path: string };

/** Errno codes of an open that say why the file is refused. Any other code is a fault. */
const openFailures = new Map<string | undefined, FileReadFailure>([
  ["ENOENT", "not-found"],
  ["ENOTDIR", "not-found"],
  ["ELOOP", "symlink"],
  ["EISDIR", "not-a-file"],
]);

type SessionFileRead = { refused: FileReadFailure } | { filename: string; bytes: Buffer };

async function readWithin(root: string, path: string, maxBytes: number): Promise<SessionFileRead> {
  const target = resolve(root, path);
  const rel = relative(root, target);
  if (isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`))
    return { refused: "outside-folders" };
  // Inside the folder, the only path safePath refuses is one through a symlink or junction.
  const resolved = await safePath(root, path).catch((error: Error) => {
    if (error instanceof HarnessError && error.code === "unsafe-path") return undefined;
    throw error;
  });
  if (!resolved) return { refused: "symlink" };
  const opened = await open(resolved, constants.O_RDONLY | constants.O_NOFOLLOW).then(
    (file) => ({ file }),
    (error: NodeJS.ErrnoException) => {
      const refused = openFailures.get(error.code);
      if (!refused) throw error;
      return { refused };
    },
  );
  if ("refused" in opened) return opened;
  const { file } = opened;
  try {
    const stat = await file.stat();
    if (!stat.isFile()) return { refused: "not-a-file" };
    if (stat.size < 1) return { refused: "empty" };
    if (stat.size > maxBytes) return { refused: "too-large" };
    const bytes = Buffer.alloc(Math.min(stat.size + 1, maxBytes + 1));
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await file.read(bytes, length, bytes.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length !== stat.size) return { refused: "changed" };
    return { filename: basename(resolved), bytes: bytes.subarray(0, length) };
  } finally {
    await file.close();
  }
}

/**
 * Reads one bounded regular file from the first of `folders` that holds it. A relative path is
 * tried in each folder in order; an absolute path must be inside one of them.
 */
export async function readSessionFile(folders: readonly string[], path: string, maxBytes: number) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new Error("Invalid file size limit.");
  const roots = await Promise.all(folders.map((folder) => realpath(folder)));
  let failure: FileReadFailure = "outside-folders";
  for (const root of roots) {
    const read = await readWithin(root, path, maxBytes);
    if (!("refused" in read)) return read;
    // The folder that holds the file explains the refusal best; a miss elsewhere says less.
    if (
      failure === "outside-folders" ||
      (failure === "not-found" && read.refused !== "outside-folders")
    )
      failure = read.refused;
  }
  throw new FileReadError(failure, roots);
}

function safeFilename(filename: string) {
  const name = filename
    .replace(/[^\w .()-]/g, "_")
    .replace(/^[ .]+|[ .]+$/g, "")
    .slice(0, filenameMaxCharacters);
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
