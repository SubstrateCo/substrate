/** A file this young may belong to a session that is opening now. */
import { runtimeLimits } from "../limits.ts";
import { nativeCall, runLifecycle } from "../native.ts";
import { Effect } from "effect";
import { createHash } from "node:crypto";
import { readdir, stat, unlink } from "node:fs/promises";
import { join } from "node:path";

export const { prefixFileMinAgeMs } = runtimeLimits.files;

/** The folder-relative path of a prefix's file. Immutable: one file per distinct prefix. */
export function prefixFilePath(prefix: string) {
  return `.substrate/prefixes/${createHash("sha256").update(prefix).digest("hex")}.md`;
}

async function entriesOf(directory: string) {
  return readdir(directory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return [];
    throw error;
  });
}

/**
 * Deletes the folder's prefix files that no open session uses and that are older than a day,
 * with temporary files a failed write left. A session that opens again writes its file again.
 */
export async function prunePrefixFiles(folder: string, used: ReadonlySet<string>, now: number) {
  const directory = join(folder, ".substrate", "prefixes");
  return runLifecycle(
    Effect.gen(function* () {
      let removed = 0;
      for (const entry of yield* nativeCall(() => entriesOf(directory))) {
        if (!entry.isFile() || used.has(`.substrate/prefixes/${entry.name}`)) continue;
        if (!entry.name.endsWith(".md") && !entry.name.endsWith(".tmp")) continue;
        const file = join(directory, entry.name);
        const changed = yield* nativeCall(() => stat(file)).pipe(
          Effect.match({ onSuccess: (found) => found.mtimeMs, onFailure: () => now }),
        );
        if (now - changed < prefixFileMinAgeMs) continue;
        if (yield* Effect.isSuccess(nativeCall(() => unlink(file)))) removed++;
      }
      return removed;
    }),
  );
}

/** Every agent and keeper folder of the account: `orgs/<org>/<agent>`, `orgs/<org>/_memory/<agent>`. */
export async function agentFolders(accountDirectory: string) {
  return runLifecycle(
    Effect.gen(function* () {
      const folders: string[] = [];
      const organizations = join(accountDirectory, "orgs");
      for (const organization of yield* nativeCall(() => entriesOf(organizations))) {
        if (!organization.isDirectory()) continue;
        const root = join(organizations, organization.name);
        for (const agent of yield* nativeCall(() => entriesOf(root))) {
          if (!agent.isDirectory()) continue;
          if (agent.name !== "_memory") folders.push(join(root, agent.name));
          else
            for (const keeper of yield* nativeCall(() => entriesOf(join(root, agent.name))))
              if (keeper.isDirectory()) folders.push(join(root, agent.name, keeper.name));
        }
      }
      return folders;
    }),
  );
}
