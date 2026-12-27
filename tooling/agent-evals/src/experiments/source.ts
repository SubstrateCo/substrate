import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";

export async function sourceFingerprint(root: string, excluded: string[] = []): Promise<string> {
  const git = Bun.spawn(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [files, errors, exit] = await Promise.all([
    new Response(git.stdout).text(),
    new Response(git.stderr).text(),
    git.exited,
  ]);
  if (exit !== 0) throw new Error(`Cannot fingerprint source: ${errors}`);
  const hash = createHash("sha256");
  const excludedPaths = excluded.map((path) => resolve(path));
  for (const path of [...new Set(files.split("\0").filter(Boolean))].sort()) {
    const absolute = resolve(root, path);
    if (excludedPaths.some((entry) => absolute === entry || absolute.startsWith(`${entry}${sep}`)))
      continue;
    hash.update(`${path}\0`);
    try {
      const bytes = await readFile(`${root}/${path}`);
      hash.update(`${bytes.length}\0`);
      hash.update(bytes);
    } catch (error) {
      if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error;
      hash.update("deleted\0");
    }
  }
  return hash.digest("hex");
}
