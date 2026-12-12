import {
  FileReadError,
  type FileReadFailure,
  type JsonObject,
  type ToolCallResult,
} from "@substrate/contracts/harness-runtime";

import { HarnessError } from "../errors.ts";
import { runtimeLimits } from "../limits.ts";
import { nativeCall, type NativeLifecycleError, runLifecycle } from "../native.ts";
import { safeId, managedPath } from "../paths.ts";
import { Effect, type Scope } from "effect";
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

const readWithin = Effect.fnUntraced(function* (
  root: string,
  path: string,
  maxBytes: number,
): Effect.fn.Return<SessionFileRead, NativeLifecycleError | HarnessError, Scope.Scope> {
  const target = resolve(root, path);
  const rel = relative(root, target);
  if (isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`))
    return { refused: "outside-folders" };
  const resolved = yield* managedPath(root, path).pipe(
    Effect.catch((error) =>
      error instanceof HarnessError && error.code === "unsafe-path"
        ? Effect.succeed(undefined)
        : Effect.fail(error),
    ),
  );
  if (!resolved) return { refused: "symlink" };
  const opened = yield* Effect.acquireRelease(
    nativeCall(() =>
      open(resolved, constants.O_RDONLY | constants.O_NOFOLLOW).then(
        (file) => ({ file }),
        (error: NodeJS.ErrnoException) => {
          const refused = openFailures.get(error.code);
          if (!refused) throw error;
          return { refused };
        },
      ),
    ),
    (opened) => ("file" in opened ? Effect.promise(() => opened.file.close()) : Effect.void),
  );
  if ("refused" in opened) return opened;
  const { file } = opened;
  const stat = yield* nativeCall(() => file.stat());
  if (!stat.isFile()) return { refused: "not-a-file" };
  if (stat.size < 1) return { refused: "empty" };
  if (stat.size > maxBytes) return { refused: "too-large" };
  const bytes = Buffer.alloc(Math.min(stat.size + 1, maxBytes + 1));
  let length = 0;
  while (length < bytes.length) {
    const { bytesRead } = yield* nativeCall(() =>
      file.read(bytes, length, bytes.length - length, length),
    );
    if (!bytesRead) break;
    length += bytesRead;
  }
  if (length !== stat.size) return { refused: "changed" };
  return { filename: basename(resolved), bytes: bytes.subarray(0, length) };
}, Effect.scoped);

/**
 * Reads one bounded regular file from the first of `folders` that holds it. A relative path is
 * tried in each folder in order; an absolute path must be inside one of them.
 */
export async function readSessionFile(folders: readonly string[], path: string, maxBytes: number) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new Error("Invalid file size limit.");
  return runLifecycle(
    Effect.gen(function* () {
      const roots = yield* Effect.forEach(folders, (folder) => nativeCall(() => realpath(folder)), {
        concurrency: "unbounded",
      });
      let failure: FileReadFailure = "outside-folders";
      for (const root of roots) {
        const read = yield* readWithin(root, path, maxBytes);
        if (!("refused" in read)) return read;
        if (
          failure === "outside-folders" ||
          (failure === "not-found" && read.refused !== "outside-folders")
        )
          failure = read.refused;
      }
      throw new FileReadError(failure, roots);
    }),
  );
}

function safeFilename(filename: string) {
  const name = filename
    .replace(/[^\w .()-]/g, "_")
    .slice(0, filenameMaxCharacters)
    .replace(/^[ .]+|[ .]+$/g, "");
  return name || "file";
}

export const saveDownload = Effect.fnUntraced(function* (
  folder: string,
  turnId: string,
  download: Download,
  data: JsonObject,
) {
  const path = `.substrate/files/${safeId(turnId)}/${safeId(download.id)}-${safeFilename(download.filename)}`;
  const target = yield* managedPath(folder, path, false, true);
  yield* nativeCall(() =>
    writeFile(target, Buffer.from(download.base64, "base64"), { mode: 0o600 }),
  );
  return { ...data, path };
});
