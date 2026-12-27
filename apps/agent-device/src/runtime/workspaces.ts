import { readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, normalize, parse, relative, sep } from "node:path";

/** Normalize before filesystem access; block traversal, UNC/device paths and ambiguous Win32 names. */
export function validateWorkspacePath(input: string) {
  const malformed = !input || input.length > 4000 || /[\0\r\n]/.test(input);
  const ambiguous =
    !isAbsolute(input) ||
    /^[/\\]{2}/.test(input) ||
    input.split(/[/\\]/).some((part) => part === ".." || part === "." || /[. ]$/.test(part));
  const invalidWindowsPath =
    process.platform === "win32" && /[:*?"<>|]/.test(input.slice(parse(input).root.length));
  if (malformed || ambiguous || invalidWindowsPath)
    throw new Error("Invalid absolute workspace path.");
  return normalize(input);
}
export async function workspacePath(
  input: string,
  roots?: readonly string[],
  dataDirectory?: string,
) {
  const path = await realpath(validateWorkspacePath(input));
  if (!(await stat(path)).isDirectory()) throw new Error("Workspace must be a directory.");
  if (dataDirectory) {
    const data = await realpath(dataDirectory);
    const contains = (parent: string, child: string) => {
      const part = relative(parent, child);
      return !isAbsolute(part) && part !== ".." && !part.startsWith(`..${sep}`);
    };
    if (contains(data, path) || contains(path, data))
      throw new Error("Workspace must not overlap the device data directory.");
  }
  if (roots) {
    const resolved = await Promise.all(roots.map((root) => realpath(root)));
    if (
      !resolved.some((root) => {
        const part = relative(root, path);
        return !isAbsolute(part) && part !== ".." && !part.startsWith(`..${sep}`);
      })
    )
      throw new Error("Workspace is outside permitted roots.");
  }
  return path;
}
export async function browseWorkspaces(input = homedir(), roots?: readonly string[]) {
  const path = await workspacePath(input, roots);
  const entries = await readdir(path, { withFileTypes: true });
  return entries
    .filter(
      (entry) => !entry.isSymbolicLink() && entry.isDirectory() && !entry.name.startsWith("."),
    )
    .slice(0, 1000)
    .map((entry) => ({ name: entry.name, path: join(path, entry.name), directory: true }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
