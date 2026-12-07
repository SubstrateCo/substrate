/** A file this young may belong to a session that is opening now. */
import { runtimeLimits } from "../limits.ts";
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
  let removed = 0;
  for (const entry of await entriesOf(directory)) {
    if (!entry.isFile() || used.has(`.substrate/prefixes/${entry.name}`)) continue;
    if (!entry.name.endsWith(".md") && !entry.name.endsWith(".tmp")) continue;
    const file = join(directory, entry.name);
    const changed = await stat(file).then(
      (found) => found.mtimeMs,
      () => now,
    );
    if (now - changed < prefixFileMinAgeMs) continue;
    if (
      await unlink(file).then(
        () => true,
        () => false,
      )
    )
      removed++;
  }
  return removed;
}

/** Every agent and keeper folder of the account: `orgs/<org>/<agent>`, `orgs/<org>/_memory/<agent>`. */
export async function agentFolders(accountDirectory: string) {
  const folders: string[] = [];
  const organizations = join(accountDirectory, "orgs");
  for (const organization of await entriesOf(organizations)) {
    if (!organization.isDirectory()) continue;
    const root = join(organizations, organization.name);
    for (const agent of await entriesOf(root)) {
      if (!agent.isDirectory()) continue;
      if (agent.name !== "_memory") folders.push(join(root, agent.name));
      else
        for (const keeper of await entriesOf(join(root, agent.name)))
          if (keeper.isDirectory()) folders.push(join(root, agent.name, keeper.name));
    }
  }
  return folders;
}
